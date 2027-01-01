"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import type { SessionUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { yen } from "@/lib/format";
import { loadBudgetDefer, type DeferRow } from "@/lib/budget-adjust-data";
import type { PricingState } from "./actions";

const monthSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

function refresh() {
  for (const p of ["/pricing", "/tasks", "/dashboard", "/payroll", "/notifications"]) {
    revalidatePath(p);
  }
}

/**
 * タスクの支給月を翌月に変え、担当者がいればおてがみBOXで知らせる。
 * 金額は変えない。計算のあとに状態が変わったタスクは触らずに false を返す。
 */
async function deferRows(
  admin: SessionUser,
  rows: DeferRow[],
  from: { year: number; month: number },
  to: { year: number; month: number },
): Promise<number> {
  const moved: DeferRow[] = [];
  for (const row of rows) {
    const finished = row.tier === "FINISHED";
    const res = await prisma.task.updateMany({
      where: {
        id: row.taskId,
        assigneeId: row.assigneeId,
        status: { in: finished ? ["REVIEW", "DONE"] : ["TODO", "IN_PROGRESS"] },
      },
      data: { payoutYear: to.year, payoutMonth: to.month },
    });
    if (res.count === 0) continue;
    moved.push(row);
    await logAudit(
      admin,
      "タスクの支給月を延期(予算に合わせた自動調整)",
      `${row.title}(${yen(row.pay)}): ${from.year}年${from.month}月 → ${to.year}年${to.month}月`,
    );
  }

  // 支払いの時期が変わることを、本人に知らせる(担当者ごとに1通)
  const byUser = new Map<string, DeferRow[]>();
  for (const r of moved) {
    if (r.assigneeId) byUser.set(r.assigneeId, [...(byUser.get(r.assigneeId) ?? []), r]);
  }
  if (byUser.size > 0) {
    await prisma.letter.createMany({
      data: [...byUser].map(([recipientId, list]) => ({
        recipientId,
        senderId: admin.id,
        senderName: admin.name,
        kind: "MESSAGE" as const,
        title: `報酬の支給月の変更のお知らせ(${to.year}年${to.month}月分へ)`,
        body: [
          `開発部の${from.year}年${from.month}月の予算の都合により、次のタスクの報酬を${to.year}年${to.month}月分の給与でお支払いします。報酬の金額は変わりません。`,
          "",
          ...list.map((r) => `・${r.title}(${yen(r.pay)})`),
          "",
          "ご不明な点や、支払いの時期について困ることがあれば、管理者までお知らせください。",
        ].join("\n"),
      })),
    });
  }
  return moved.length;
}

/**
 * 予算に合わせた調整を実行する: 案で「翌月に回す」とされた未完了タスクの支給月を翌月にする。
 * 完了分は支払いの期限があるため、ここではまとめて回さない(deferFinishedTask で1件ずつ)。
 */
export async function runBudgetDefer(
  _prev: PricingState,
  formData: FormData,
): Promise<PricingState> {
  const admin = await requireUser();
  if (admin.role !== "ADMIN") return { error: "権限がありません" };
  const parsed = monthSchema.safeParse({
    year: formData.get("year"),
    month: formData.get("month"),
  });
  if (!parsed.success) return { error: "対象の月が正しくありません" };
  const { year, month } = parsed.data;

  const view = await loadBudgetDefer(year, month);
  if (view.budget === null) return { error: "先にこの月の予算を設定してください" };
  const targets = view.rows.filter((r) => r.defer && r.tier !== "FINISHED");
  if (targets.length === 0) return { ok: "まとめて回せる未完了タスクはありません。" };

  const count = await deferRows(admin, targets, { year, month }, view.next);
  refresh();
  return {
    ok: `${count}件のタスクの支給月を ${view.next.year}年${view.next.month}月 に変更しました。金額は変えていません。`,
  };
}

/** 完了分(完了申請中・完了済み)のタスク1件の支給月を、翌月に回す */
export async function deferFinishedTask(
  year: number,
  month: number,
  taskId: string,
): Promise<PricingState> {
  const admin = await requireUser();
  if (admin.role !== "ADMIN") return { error: "権限がありません" };
  if (!monthSchema.safeParse({ year, month }).success) {
    return { error: "対象の月が正しくありません" };
  }

  const view = await loadBudgetDefer(year, month);
  const row = view.rows.find((r) => r.taskId === taskId);
  if (!row || row.tier !== "FINISHED" || !row.defer) {
    return { error: "このタスクは、いまは回す対象ではありません。画面を開き直してください" };
  }
  if (row.blocked) return { error: row.blocked };

  const count = await deferRows(admin, [row], { year, month }, view.next);
  refresh();
  return count > 0
    ? { ok: `「${row.title}」の支給月を ${view.next.year}年${view.next.month}月 に変更しました。` }
    : { error: "タスクの状態が変わったため、変更しませんでした" };
}
