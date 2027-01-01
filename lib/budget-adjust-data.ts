import "server-only";
import { prisma } from "@/lib/db";
import { formatDate, formatDateTime } from "@/lib/format";
import {
  computePayroll,
  getPaySchedule,
  getSetting,
  memberMonthlyPayout,
  payoutSchedule,
  taskPayable,
} from "@/lib/payroll";
import { describeChange } from "@/lib/payout-change";
import { expectedPayoutMonth } from "@/lib/pricing";
import { payDateOf } from "@/lib/pay-schedule";
import { loadPricingPicture } from "@/lib/pricing-data";
import { taskAmount } from "@/lib/reward";
import {
  nextMonth,
  payDeadline,
  planBudgetDefer,
  type DeferTier,
} from "@/lib/budget-adjust";
import type { Task } from "@/lib/generated/prisma";

export type DeferRow = {
  taskId: string;
  title: string;
  tier: DeferTier;
  /** この月に支払う額 */
  pay: number;
  assigneeId: string | null;
  assigneeName: string | null;
  /** 案で「翌月に回す」とされたか */
  defer: boolean;
  /** 完了分だけ: 支払いの期限(受け取った日から60日目、"YYYY-MM-DD") */
  deadline: string | null;
  /** 完了分だけ: 翌月に回したときの支給日("YYYY-MM-DD") */
  deferPayDate: string | null;
  /** 回せない理由(回せるなら null) */
  blocked: string | null;
  /** すでに分割払いになっているか(pay はこの月に払う1回目の額) */
  split: boolean;
  /** 返事待ちのお願い */
  pending: { id: string; text: string } | null;
};

export type BudgetDeferView = {
  budget: number | null;
  /** 動かせない支払い(確定済みの給与・手入力の給与・食事補助・経費精算・特別支給) */
  fixed: number;
  /** タスクの報酬に使える額 = 予算 − 動かせない支払い(予算が未設定なら null) */
  room: number | null;
  payNow: number;
  deferTotal: number;
  shortage: number;
  rows: DeferRow[];
  /** 回す先(翌月)の見通し */
  next: {
    year: number;
    month: number;
    budget: number | null;
    /** いまの翌月の支払い見込み(決まっている額 + 未完了タスク)。回す分は含まない */
    expected: number;
  };
};

/** 指定月の「支給月を翌月に回す案」を、今の記録から計算する(保存はしない) */
export async function loadBudgetDefer(
  year: number,
  month: number,
): Promise<BudgetDeferView> {
  const now = new Date();
  const schedule = await getPaySchedule();
  const to = nextMonth(year, month);
  const [budget, setting, members, unfinished, nextPicture, nextConfirmed] =
    await Promise.all([
      prisma.monthlyBudget.findUnique({ where: { year_month: { year, month } } }),
      getSetting(),
      prisma.user.findMany({ where: { active: true }, select: { id: true } }),
      prisma.task.findMany({
        where: { status: { in: ["TODO", "IN_PROGRESS", "REVIEW"] } },
        include: { installments: true },
      }),
      loadPricingPicture(to.year, to.month),
      prisma.payroll.findMany({
        where: { year: to.year, month: to.month, status: "CONFIRMED" },
        select: { userId: true },
      }),
    ]);
  const nextLocked = new Set(nextConfirmed.map((p) => p.userId));

  let fixed = 0;
  const done: Task[] = [];
  // この月に払う額(分割払いなら1回目の額)
  const payOf = new Map<string, number>();
  const splitIds = new Set<string>();
  for (const m of members) {
    const payout = await memberMonthlyPayout(
      m.id,
      year,
      month,
      setting.defaultPayrollMethod,
    );
    // 確定済み・手入力の給与は、この機能では動かさない
    if (payout.status === "CONFIRMED" || payout.method === "MONTHLY_MANUAL") {
      fixed += payout.total;
      continue;
    }
    const { lines } = await computePayroll(m.id, year, month, payout.method);
    let movable = 0;
    for (const { task, part } of lines) {
      // 分割払いの2回目以降は、本人と約束した月なので動かさない
      if (part.index > 1) continue;
      movable += part.amount;
      done.push(task);
      payOf.set(task.id, part.amount);
      if (part.count > 1) splitIds.add(task.id);
    }
    fixed += payout.total - movable; // 食事補助・経費精算・特別支給・分割の2回目以降
  }
  // 完了申請中のタスクも、分割していれば1回目の額だけを数える
  for (const t of unfinished) {
    if (t.status !== "REVIEW" || t.installments.length === 0) continue;
    const base = expectedPayoutMonth(t, now, schedule);
    payOf.set(t.id, payoutSchedule(taskPayable(t), base, t.installments)[0].amount);
    splitIds.add(t.id);
  }

  const inMonth = (t: Task) => {
    const m = expectedPayoutMonth(t, now, schedule);
    return m.year === year && m.month === month;
  };
  const time = (d: Date | null) => d?.getTime() ?? Infinity;
  const isFinished = (t: Task) => t.status === "DONE" || t.status === "REVIEW";
  const received = (t: Task) => t.submittedAt ?? t.completedAt;
  const all = [...done, ...unfinished.filter(inMonth)].sort((a, b) =>
    isFinished(a) && isFinished(b)
      ? // 完了分: 最近終わったものから(支払いの期限まで余裕がある)
        time(received(b)) - time(received(a))
      : // 未完了: 期限が遠いもの・期限なしから(急がない)
        time(b.dueDate) - time(a.dueDate),
  );

  const names = await prisma.user.findMany({
    where: { id: { in: all.flatMap((t) => (t.assigneeId ? [t.assigneeId] : [])) } },
    select: { id: true, name: true },
  });
  const nameOf = new Map(names.map((u) => [u.id, u.name]));
  const requests = await prisma.payoutChangeRequest.findMany({
    where: { taskId: { in: all.map((t) => t.id) }, status: { in: ["PENDING", "DECLINED"] } },
    orderBy: { createdAt: "desc" },
  });
  // 直近のお願い(担当者が変わっていたら、前の担当者へのお願いは数えない)
  const latest = (t: Task) =>
    requests.find((q) => q.taskId === t.id && q.userId === t.assigneeId) ?? null;

  const base = all.map((t) => {
    const finished = isFinished(t);
    const got = finished ? received(t) : null;
    const deadline = got ? payDeadline(got) : null;
    const req = latest(t);
    let blocked: string | null = null;
    if (t.assigneeId && nextLocked.has(t.assigneeId)) {
      blocked = `${to.year}年${to.month}月の給与が確定済みのため、回せません`;
    } else if (req?.status === "DECLINED" && req.kind === "DEFER") {
      blocked = "本人が先送りを承諾しなかったため、自動では選びません";
    }
    return {
      taskId: t.id,
      title: t.title,
      tier: (finished
        ? "FINISHED"
        : t.assigneeId
          ? "OPEN_ASSIGNED"
          : "OPEN_UNASSIGNED") as DeferTier,
      pay: payOf.get(t.id) ?? (finished ? taskPayable(t) : taskAmount(t)),
      split: splitIds.has(t.id),
      pending:
        req?.status === "PENDING" ? { id: req.id, text: describeChange(req) } : null,
      assigneeId: t.assigneeId,
      assigneeName: t.assigneeId ? (nameOf.get(t.assigneeId) ?? null) : null,
      deadline,
      deferPayDate: got ? payDateOf(schedule, to).date : null,
      blocked,
    };
  });

  const next = {
    ...to,
    budget: nextPicture.budget?.amount ?? null,
    expected: nextPicture.committed.total + nextPicture.openTotal,
  };
  const payNow = base.reduce((s, r) => s + r.pay, 0);
  if (!budget) {
    return {
      budget: null,
      fixed,
      room: null,
      payNow,
      deferTotal: 0,
      shortage: 0,
      rows: base.map((r) => ({ ...r, defer: false })),
      next,
    };
  }
  const plan = planBudgetDefer(
    base.map((r) => ({
      id: r.taskId,
      tier: r.tier,
      pay: r.pay,
      deferrable: r.blocked === null,
    })),
    budget.amount - fixed,
  );
  const deferIds = new Set(plan.deferIds);
  return {
    budget: budget.amount,
    fixed,
    room: plan.room,
    payNow,
    deferTotal: plan.deferTotal,
    shortage: plan.shortage,
    rows: base.map((r) => ({ ...r, defer: deferIds.has(r.taskId) })),
    next,
  };
}

export type PayoutChangeItem = {
  id: string;
  title: string;
  userName: string;
  text: string;
  status: "PENDING" | "AGREED" | "DECLINED" | "CANCELED";
  createdAt: string;
  decidedAt: string | null;
  /** DEFER で期限も変えるとき */
  newDueDate: string | null;
};

/**
 * 支払いの変更のお願いの一覧(新しい順)。userId を渡すとその人あてだけ。
 * 承諾した内容と日時を、管理者と本人の両方があとから見られるようにする。
 */
export async function listPayoutChanges(
  userId?: string,
  take = 20,
): Promise<PayoutChangeItem[]> {
  const list = await prisma.payoutChangeRequest.findMany({
    where: userId ? { userId } : {},
    include: {
      task: { select: { title: true } },
      user: { select: { name: true } },
    },
    orderBy: { createdAt: "desc" },
    take,
  });
  return list.map((r) => ({
    id: r.id,
    title: r.task.title,
    userName: r.user.name,
    text: describeChange(r),
    status: r.status,
    createdAt: formatDateTime(r.createdAt),
    decidedAt: r.decidedAt ? formatDateTime(r.decidedAt) : null,
    newDueDate: r.newDueDate ? formatDate(r.newDueDate) : null,
  }));
}
