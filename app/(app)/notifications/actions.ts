"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { LETTER_TEMPLATES, PROCEDURE_LABEL, normalizeSignature } from "@/lib/letters";

export type LetterFormState = { error?: string; ok?: string };

function revalidate() {
  // サイドバーの件数バッジも更新するためレイアウトごと再検証
  revalidatePath("/", "layout");
}

const ALL_MEMBERS = "__ALL_MEMBERS__";

const sendSchema = z.object({
  template: z.enum(LETTER_TEMPLATES.map((t) => t.value) as ["MESSAGE", "NDA"]),
  recipient: z.string().min(1, "宛先を選んでください"),
  title: z.string().trim().min(1, "件名は必須です").max(100, "件名は100文字以内にしてください"),
  body: z.string().trim().min(1, "本文は必須です").max(20000, "本文が長すぎます"),
});

/** 管理者: おてがみ(メッセージ / 事務手続き)を送る */
export async function sendLetter(
  _prev: LetterFormState,
  formData: FormData,
): Promise<LetterFormState> {
  const admin = await requireUser();
  if (admin.role !== "ADMIN") return { error: "権限がありません" };

  const parsed = sendSchema.safeParse({
    template: formData.get("template"),
    recipient: formData.get("recipient"),
    title: formData.get("title"),
    body: formData.get("body"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "入力エラー" };
  }
  const d = parsed.data;

  const recipients =
    d.recipient === ALL_MEMBERS
      ? await prisma.user.findMany({
          where: { active: true, role: "MEMBER" },
          select: { id: true, name: true },
        })
      : await prisma.user.findMany({
          where: { id: d.recipient, active: true },
          select: { id: true, name: true },
        });
  if (recipients.length === 0) {
    return { error: "送信できる宛先がいません" };
  }

  const procedureType = d.template === "MESSAGE" ? null : d.template;
  const isProcedure = procedureType !== null;
  await prisma.letter.createMany({
    data: recipients.map((r) => ({
      recipientId: r.id,
      senderId: admin.id,
      senderName: admin.name,
      kind: isProcedure ? "PROCEDURE" : "MESSAGE",
      procedureType,
      title: d.title,
      body: d.body,
    })),
  });

  const kindLabel = procedureType ? PROCEDURE_LABEL[procedureType] : "メッセージ";
  const toLabel =
    d.recipient === ALL_MEMBERS
      ? `全メンバー(${recipients.length}名)`
      : recipients[0].name;
  await logAudit(admin, "おてがみ送信", `${kindLabel}「${d.title}」→ ${toLabel}`);
  revalidate();
  return { ok: `${toLabel} に送信しました` };
}

/** 受信者: メッセージを既読にする */
export async function markLetterRead(id: string): Promise<void> {
  const user = await requireUser();
  await prisma.letter.updateMany({
    where: { id, recipientId: user.id, readAt: null },
    data: { readAt: new Date() },
  });
  revalidate();
}

/** 受信者: 事務手続き(NDA 等)に同意して完了する。署名は登録氏名と一致が必要 */
export async function completeProcedure(
  _prev: LetterFormState,
  formData: FormData,
): Promise<LetterFormState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const signedName = String(formData.get("signedName") ?? "").trim();
  const agreed = formData.get("agree") === "on";

  const letter = await prisma.letter.findFirst({
    where: { id, recipientId: user.id, kind: "PROCEDURE" },
  });
  if (!letter) return { error: "手続きが見つかりません" };
  if (letter.completedAt) return { error: "この手続きは完了済みです" };
  if (!agreed) return { error: "内容に同意するにチェックを入れてください" };
  if (!signedName) return { error: "署名として氏名を入力してください" };
  if (normalizeSignature(signedName) !== normalizeSignature(user.name)) {
    return {
      error: `署名は登録されている氏名「${user.name}」と同じにしてください`,
    };
  }

  const now = new Date();
  await prisma.letter.update({
    where: { id: letter.id },
    data: { completedAt: now, readAt: letter.readAt ?? now, signedName },
  });
  const label = letter.procedureType
    ? PROCEDURE_LABEL[letter.procedureType]
    : "事務手続き";
  await logAudit(user, "事務手続き完了", `${label}「${letter.title}」署名: ${signedName}`);
  revalidate();
  return { ok: "手続きが完了しました" };
}
