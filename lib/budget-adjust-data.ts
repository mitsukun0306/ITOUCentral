import "server-only";
import { prisma } from "@/lib/db";
import { jstYearMonth } from "@/lib/format";
import {
  computePayroll,
  getSetting,
  memberMonthlyPayout,
  taskPayable,
} from "@/lib/payroll";
import { expectedPayoutMonth } from "@/lib/pricing";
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
  /** 回せない理由(回せるなら null) */
  blocked: string | null;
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

const ymd = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** 指定月の「支給月を翌月に回す案」を、今の記録から計算する(保存はしない) */
export async function loadBudgetDefer(
  year: number,
  month: number,
): Promise<BudgetDeferView> {
  const now = jstYearMonth();
  const to = nextMonth(year, month);
  const [budget, setting, members, unfinished, nextPicture, nextConfirmed] =
    await Promise.all([
      prisma.monthlyBudget.findUnique({ where: { year_month: { year, month } } }),
      getSetting(),
      prisma.user.findMany({ where: { active: true }, select: { id: true } }),
      prisma.task.findMany({
        where: { status: { in: ["TODO", "IN_PROGRESS", "REVIEW"] } },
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
    const { amount, tasks } = await computePayroll(m.id, year, month, payout.method);
    fixed += payout.total - amount; // 食事補助・経費精算・特別支給
    done.push(...tasks);
  }

  const inMonth = (t: Task) => {
    const m = expectedPayoutMonth(t, now);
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

  const base = all.map((t) => {
    const finished = isFinished(t);
    const got = finished ? received(t) : null;
    const deadline = got ? payDeadline(got) : null;
    let blocked: string | null = null;
    if (t.assigneeId && nextLocked.has(t.assigneeId)) {
      blocked = `${to.year}年${to.month}月の給与が確定済みのため、回せません`;
    } else if (deadline && deadline < ymd(to.year, to.month, 1)) {
      blocked = "支払いの期限を過ぎてしまうため、回せません";
    }
    return {
      taskId: t.id,
      title: t.title,
      tier: (finished
        ? "FINISHED"
        : t.assigneeId
          ? "OPEN_ASSIGNED"
          : "OPEN_UNASSIGNED") as DeferTier,
      pay: finished ? taskPayable(t) : taskAmount(t),
      assigneeId: t.assigneeId,
      assigneeName: t.assigneeId ? (nameOf.get(t.assigneeId) ?? null) : null,
      deadline,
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
