"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { sha256 } from "@/lib/letter-proof";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser, verifyPassword } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import {
  CONSENT_IDENTITY_METHOD,
  LETTER_TEMPLATES,
  PROCEDURE_LABEL,
  RECIPIENT_ALL_MEMBERS,
  RECIPIENT_PENDING_CONSENT,
  normalizeSignature,
  parseConsent,
} from "@/lib/letters";

export type LetterFormState = { error?: string; ok?: string };

function revalidate() {
  // サイドバーの件数バッジも更新するためレイアウトごと再検証
  revalidatePath("/", "layout");
}

const ALL_MEMBERS = RECIPIENT_ALL_MEMBERS;

const sendSchema = z.object({
  template: z.enum(LETTER_TEMPLATES.map((t) => t.value) as ["MESSAGE", "NDA", "CONSENT"]),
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

  // 送り直し: 同意書が未対応(同意も「同意しない」もまだ)の人だけが宛先
  const resend = d.recipient === RECIPIENT_PENDING_CONSENT;
  if (resend && d.template !== "CONSENT") {
    return { error: "送り直しは同意書だけで使えます" };
  }
  const pendingConsent = {
    kind: "PROCEDURE" as const,
    procedureType: "CONSENT" as const,
    completedAt: null,
    declinedAt: null,
    withdrawnAt: null,
  };
  const select = { id: true, name: true, legalName: true };
  const recipients = resend
    ? await prisma.user.findMany({
        where: { active: true, letters: { some: pendingConsent } },
        select,
      })
    : d.recipient === ALL_MEMBERS
      ? await prisma.user.findMany({ where: { active: true, role: "MEMBER" }, select })
      : await prisma.user.findMany({ where: { id: d.recipient, active: true }, select });
  if (resend && recipients.length === 0) {
    return { error: "未対応の同意書がある人はいません" };
  }
  if (recipients.length === 0) {
    return { error: "送信できる宛先がいません" };
  }
  if (d.template === "CONSENT" && parseConsent(d.body).items.length === 0) {
    return {
      error: "同意書には項目が1つ以上必要です。項目の見出しは行頭を「■」で始めてください",
    };
  }

  const procedureType = d.template === "MESSAGE" ? null : d.template;
  const isProcedure = procedureType !== null;
  const create = prisma.letter.createMany({
    data: recipients.map((r) => ({
      recipientId: r.id,
      senderId: admin.id,
      senderName: admin.name,
      kind: isProcedure ? ("PROCEDURE" as const) : ("MESSAGE" as const),
      procedureType,
      title: d.title,
      body: d.body,
    })),
  });
  if (resend) {
    // 前の版(未対応のものだけ)を取り下げてから新しい版を送る。回答済みのものは変えない
    await prisma.$transaction([
      prisma.letter.updateMany({
        where: { ...pendingConsent, recipientId: { in: recipients.map((r) => r.id) } },
        data: { withdrawnAt: new Date() },
      }),
      create,
    ]);
  } else {
    await create;
  }

  const kindLabel = procedureType ? PROCEDURE_LABEL[procedureType] : "メッセージ";
  const toLabel =
    d.recipient === ALL_MEMBERS
      ? `全メンバー(${recipients.length}名)`
      : resend
        ? `未対応の${recipients.length}名(${recipients.map((r) => r.name).join("、")})`
        : recipients[0].name;
  await logAudit(
    admin,
    resend ? "同意書の送り直し" : "おてがみ送信",
    `${kindLabel}「${d.title}」→ ${toLabel}${resend ? "。前の版は取り下げ" : ""}`,
  );
  revalidate();
  // 同意書は本名で署名するため、本名が未登録の人は登録するまで同意できない
  const noLegalName =
    d.template === "CONSENT" ? recipients.filter((r) => !r.legalName) : [];
  return {
    ok:
      `${toLabel} に${resend ? "送り直しました(前の版は取り下げ)" : "送信しました"}` +
      (noLegalName.length > 0
        ? `。本名が未登録の人(${noLegalName.map((r) => r.name).join("、")})は、メンバー管理で本名を登録するまで同意できません`
        : ""),
  };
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

const PNG_DATA_URL = "data:image/png;base64,";
const MAX_SIGNATURE_BYTES = 300 * 1024;

/** 手書き署名(canvas の PNG data URL)を検証してバイト列にする */
function parseSignature(dataUrl: string): Buffer | null {
  if (!dataUrl.startsWith(PNG_DATA_URL)) return null;
  const buf = Buffer.from(dataUrl.slice(PNG_DATA_URL.length), "base64");
  if (buf.length < 100 || buf.length > MAX_SIGNATURE_BYTES) return null;
  // PNG のシグネチャ(先頭8バイト)を確認
  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!magic.every((b, i) => buf[i] === b)) return null;
  return buf;
}

/**
 * 受信者: 事務手続き(NDA 等)に同意して完了する。
 * 氏名(登録氏名と一致)+ 手書き署名が必要。証跡として本文ハッシュ・日時・IP・ブラウザ情報を残す。
 */
export async function completeProcedure(
  _prev: LetterFormState,
  formData: FormData,
): Promise<LetterFormState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const signedName = String(formData.get("signedName") ?? "").trim();
  const agreed = formData.get("agree") === "on";
  const signature = String(formData.get("signature") ?? "");

  const letter = await prisma.letter.findFirst({
    where: { id, recipientId: user.id, kind: "PROCEDURE" },
  });
  if (!letter) return { error: "手続きが見つかりません" };
  if (letter.completedAt) return { error: "この手続きは完了済みです" };
  if (letter.withdrawnAt) {
    return { error: "この同意書は取り下げられました。新しい版がおてがみBOXに届いています" };
  }
  const isConsent = letter.procedureType === "CONSENT";
  if (isConsent && letter.declinedAt) {
    return { error: "この同意書は「同意しない」で回答済みです" };
  }
  let agreedItems: number | null = null;
  if (isConsent) {
    // 同意書: 全項目への同意 + 本名の署名 + パスワード再入力(本人確認)
    const items = parseConsent(letter.body).items;
    const checked = new Set(formData.getAll("agreeItem").map(String));
    const missing = items.findIndex((_, i) => !checked.has(String(i)));
    if (missing >= 0) {
      return {
        error: `「${items[missing].heading}」に同意のチェックがありません。同意できない場合は「同意しない」を選んでください`,
      };
    }
    agreedItems = items.length;
    if (!agreed) return { error: "内容に同意するにチェックを入れてください" };

    const me = await prisma.user.findUnique({
      where: { id: user.id },
      select: { legalName: true, passwordHash: true },
    });
    if (!me) return { error: "ユーザーが見つかりません" };
    if (!me.legalName) {
      return {
        error: "本名がまだ登録されていません。管理者に本名の登録を依頼してください",
      };
    }
    if (!signedName) return { error: "署名として本名を入力してください" };
    // 登録された本名は画面に出さない(本人なら知っているはずの情報として照合する)
    if (normalizeSignature(signedName) !== normalizeSignature(me.legalName)) {
      await logAudit(user, "同意書の本人確認に失敗", `「${letter.title}」本名が一致しない`);
      return {
        error: "入力した本名が、登録されている本名と一致しません。違っている場合は管理者に確認してください",
      };
    }
    const password = String(formData.get("password") ?? "");
    if (!password) return { error: "本人確認のため、ログインのパスワードを入力してください" };
    if (!(await verifyPassword(password, me.passwordHash))) {
      await logAudit(user, "同意書の本人確認に失敗", `「${letter.title}」パスワードが違う`);
      return { error: "パスワードが違います" };
    }
  } else {
    if (!agreed) return { error: "内容に同意するにチェックを入れてください" };
    if (!signedName) return { error: "署名として氏名を入力してください" };
    if (normalizeSignature(signedName) !== normalizeSignature(user.name)) {
      return {
        error: `署名は登録されている氏名「${user.name}」と同じにしてください`,
      };
    }
  }

  if (!signature) return { error: "手書きで署名してください" };
  const signatureImage = parseSignature(signature);
  if (!signatureImage) return { error: "署名の画像が正しくありません。書き直してください" };

  const h = await headers();
  const ip =
    h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
  const userAgent = h.get("user-agent")?.slice(0, 500) ?? null;

  const now = new Date();
  // 二重送信対策: 未完了のときだけ更新する
  const res = await prisma.letter.updateMany({
    where: { id: letter.id, completedAt: null, declinedAt: null, withdrawnAt: null },
    data: {
      identityMethod: isConsent ? CONSENT_IDENTITY_METHOD : null,
      agreedItems,
      completedAt: now,
      readAt: letter.readAt ?? now,
      signedName,
      signatureImage: new Uint8Array(signatureImage),
      signatureMime: "image/png",
      signedBodyHash: sha256(letter.body),
      signedIp: ip,
      signedUserAgent: userAgent,
    },
  });
  if (res.count === 0) return { error: "この手続きは完了済みです" };
  const label = letter.procedureType
    ? PROCEDURE_LABEL[letter.procedureType]
    : "事務手続き";
  await logAudit(
    user,
    isConsent ? "同意書に同意" : "事務手続き完了",
    `${label}「${letter.title}」署名: ${signedName}` +
      (isConsent ? `(全${agreedItems}項目・パスワード再入力で本人確認)` : ""),
  );
  revalidate();
  return { ok: "手続きが完了しました" };
}

/** 受信者: 同意書に「同意しない」と回答する(理由は任意)。管理者に伝わり、おてがみBOXからは外れる */
export async function declineConsent(
  _prev: LetterFormState,
  formData: FormData,
): Promise<LetterFormState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 1000);

  const letter = await prisma.letter.findFirst({
    where: { id, recipientId: user.id, kind: "PROCEDURE", procedureType: "CONSENT" },
  });
  if (!letter) return { error: "同意書が見つかりません" };
  if (letter.completedAt) return { error: "この同意書は同意済みです" };
  if (letter.withdrawnAt) {
    return { error: "この同意書は取り下げられました。新しい版がおてがみBOXに届いています" };
  }

  const now = new Date();
  const res = await prisma.letter.updateMany({
    where: { id: letter.id, completedAt: null, declinedAt: null, withdrawnAt: null },
    data: {
      declinedAt: now,
      declineReason: reason || null,
      readAt: letter.readAt ?? now,
    },
  });
  if (res.count === 0) return { error: "この同意書は回答済みです" };
  await logAudit(
    user,
    "同意書に同意しない",
    `「${letter.title}」${reason ? ` 理由: ${reason}` : ""}`,
  );
  revalidate();
  return { ok: "「同意しない」で回答しました" };
}
