"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import type { SessionUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { jstMidnight } from "@/lib/format";
import { loadBudgetDefer } from "@/lib/budget-adjust-data";
import {
  confirmedAmong,
  describeChange,
  equalSplit,
  isFinished,
  payoutBasis,
  ymLabel,
} from "@/lib/payout-change";
import { getPaySchedule, type YearMonth } from "@/lib/payroll";
import type { Task } from "@/lib/generated/prisma";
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

async function requireAdmin(): Promise<SessionUser | null> {
  const user = await requireUser();
  return user.role === "ADMIN" ? user : null;
}

type Outcome = { done: "applied" | "asked" | "same" } | { error: string };

/**
 * タスクの先送り。担当者がいなければその場で支給月(と期限)を変える。
 * 担当者がいれば、本人への「お願い」を作る(承諾されるまで何も変えない)。
 */
async function defer(
  admin: SessionUser,
  task: Task,
  to: YearMonth,
  newDueDate: Date | null,
): Promise<Outcome> {
  const { amount, base } = payoutBasis(task, await getPaySchedule());
  if (to.year * 12 + to.month <= base.year * 12 + base.month) {
    return { error: "先送りする月は、今の支給月より後にしてください" };
  }
  const due = isFinished(task) ? null : newDueDate;

  if (task.assigneeId === null) {
    await prisma.task.update({
      where: { id: task.id },
      data: { payoutYear: to.year, payoutMonth: to.month, ...(due ? { dueDate: due } : {}) },
    });
    await logAudit(
      admin,
      "タスクを先送り(担当者なし)",
      `${task.title}: ${ymLabel(base)} → ${ymLabel(to)}`,
    );
    return { done: "applied" };
  }

  const locked = await confirmedAmong(task.assigneeId, [base, to]);
  if (locked.length > 0) {
    return { error: `${locked.map(ymLabel).join("・")}の給与は確定済みのため、変更できません` };
  }
  const same = await prisma.payoutChangeRequest.findFirst({
    where: {
      taskId: task.id,
      userId: task.assigneeId,
      status: "PENDING",
      kind: "DEFER",
      amount,
      toYear: to.year,
      toMonth: to.month,
      newDueDate: due,
    },
  });
  if (same) return { done: "same" };
  const data = {
    taskId: task.id,
    userId: task.assigneeId,
    kind: "DEFER" as const,
    amount,
    fromYear: base.year,
    fromMonth: base.month,
    toYear: to.year,
    toMonth: to.month,
    newDueDate: due,
    createdById: admin.id,
  };
  await replacePending(task.id, data);
  await logAudit(admin, "先送りをお願い", `${task.title}: ${describeChange({ ...data, parts: null })}`);
  return { done: "asked" };
}

/** 同じタスクの返事待ちのお願いを取り下げて、新しいお願いに置き換える */
async function replacePending(
  taskId: string,
  data: Parameters<typeof prisma.payoutChangeRequest.create>[0]["data"],
) {
  await prisma.$transaction([
    prisma.payoutChangeRequest.updateMany({
      where: { taskId, status: "PENDING" },
      data: { status: "CANCELED", decidedAt: new Date() },
    }),
    prisma.payoutChangeRequest.create({ data }),
  ]);
}

/**
 * 予算に合わせた調整を実行する: 案で「翌月に回す」とされたタスクを先送りする。
 * 担当者がいないタスクはその場で変更し、担当者がいるタスクは本人に承諾をお願いする。
 */
export async function runBudgetDefer(
  _prev: PricingState,
  formData: FormData,
): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };
  const parsed = monthSchema.safeParse({
    year: formData.get("year"),
    month: formData.get("month"),
  });
  if (!parsed.success) return { error: "対象の月が正しくありません" };
  const { year, month } = parsed.data;

  const view = await loadBudgetDefer(year, month);
  if (view.budget === null) return { error: "先にこの月の予算を設定してください" };
  const targets = view.rows.filter((r) => r.defer);

  let applied = 0;
  let asked = 0;
  for (const row of targets) {
    const task = await prisma.task.findUnique({ where: { id: row.taskId } });
    // 計算のあとに担当者が変わったタスクは触らない
    if (!task || task.assigneeId !== row.assigneeId) continue;
    const to = { year: view.next.year, month: view.next.month };
    const res = await defer(admin, task, to, null);
    if ("done" in res && res.done === "applied") applied++;
    if ("done" in res && res.done === "asked") asked++;
  }
  refresh();
  const parts = [
    applied > 0 && `担当者がいないタスク ${applied}件を ${ymLabel(view.next)} に先送りしました`,
    asked > 0 && `${asked}件について、本人に先送りの承諾をお願いしました`,
  ].filter(Boolean);
  return {
    ok: parts.length > 0 ? `${parts.join("。")}。` : "新しく変更・お願いするものはありませんでした。",
  };
}

/** タスク1件の先送り(管理者が月と、未完了なら新しい期限を指定) */
export async function requestDefer(
  taskId: string,
  toYear: number,
  toMonth: number,
  newDue: string | null,
): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };
  if (!monthSchema.safeParse({ year: toYear, month: toMonth }).success) {
    return { error: "先送りする月が正しくありません" };
  }
  if (newDue !== null && !/^\d{4}-\d{2}-\d{2}$/.test(newDue)) {
    return { error: "期限の日付が正しくありません" };
  }
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task) return { error: "タスクが見つかりません" };

  const res = await defer(
    admin,
    task,
    { year: toYear, month: toMonth },
    newDue ? jstMidnight(newDue) : null,
  );
  if ("error" in res) return res;
  refresh();
  return {
    ok:
      res.done === "applied"
        ? "先送りしました(担当者がいないため、そのまま変更しました)。"
        : res.done === "same"
          ? "同じ内容のお願いが、すでに返事待ちです。"
          : "本人に先送りの承諾をお願いしました。承諾されるまでは元のままです。",
  };
}

/** 完了分のタスク1件の報酬を、合計は変えずに count 回(毎月)に分けて払うお願い */
export async function requestSplit(taskId: string, count: number): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };
  if (!Number.isInteger(count) || count < 2 || count > 12) {
    return { error: "分ける回数は 2〜12 回で指定してください" };
  }
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task) return { error: "タスクが見つかりません" };
  if (!isFinished(task)) {
    return { error: "分割できるのは、完了した(完了申請中の)タスクだけです。未完了のタスクは先送りを使ってください" };
  }
  if (task.assigneeId === null) return { error: "担当者がいないタスクは分割できません" };

  const { amount, base } = payoutBasis(task, await getPaySchedule());
  if (amount < count) return { error: "報酬額が小さすぎて、この回数には分けられません" };
  const { later } = equalSplit(amount, base, count);
  const locked = await confirmedAmong(task.assigneeId, [base, ...later]);
  if (locked.length > 0) {
    return { error: `${locked.map(ymLabel).join("・")}の給与は確定済みのため、変更できません` };
  }
  const data = {
    taskId: task.id,
    userId: task.assigneeId,
    kind: "SPLIT" as const,
    amount,
    fromYear: base.year,
    fromMonth: base.month,
    parts: later,
    createdById: admin.id,
  };
  await replacePending(task.id, data);
  await logAudit(
    admin,
    "分割払いをお願い",
    `${task.title}: ${describeChange({ ...data, toYear: null, toMonth: null })}`,
  );
  refresh();
  return { ok: "本人に分割払いの承諾をお願いしました。承諾されるまでは元のままです。" };
}

/** 返事待ちのお願いを取り下げる */
export async function withdrawPayoutChange(id: string): Promise<PricingState> {
  const admin = await requireAdmin();
  if (!admin) return { error: "権限がありません" };
  const req = await prisma.payoutChangeRequest.findUnique({
    where: { id },
    include: { task: { select: { title: true } } },
  });
  if (!req || req.status !== "PENDING") return { error: "返事待ちのお願いが見つかりません" };
  await prisma.payoutChangeRequest.update({
    where: { id },
    data: { status: "CANCELED", decidedAt: new Date() },
  });
  await logAudit(admin, "支払いの変更のお願いを取り下げ", req.task.title);
  refresh();
  return { ok: "お願いを取り下げました" };
}
