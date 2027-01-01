import "server-only";
import { prisma } from "@/lib/db";
import {
  getPaySchedule,
  getSetting,
  memberMonthlyPayout,
  monthRange,
  payoutSchedule,
  taskAmount,
  taskPayable,
} from "@/lib/payroll";
import { expectedPayoutMonth, type PricingTask } from "@/lib/pricing";

export type PricingPicture = {
  budget: { amount: number; source: "MANUAL" | "YORISOI"; note: string | null; updatedAt: Date } | null;
  /** 支払いが決まっている額の内訳 */
  committed: { payouts: number; review: number; total: number };
  /** 未完了(未着手・進行中)で、この月の支払いになる見込みのタスク */
  openTasks: PricingTask[];
  openTotal: number;
  /** 未完了タスクに使える額 = 予算 − 支払いが決まっている額(予算が未設定なら null) */
  available: number | null;
  history: { title: string; amount: number }[];
};

/** 指定月の収支の見通しを、今の記録から計算する(保存はしない) */
export async function loadPricingPicture(
  year: number,
  month: number,
): Promise<PricingPicture> {
  const now = new Date();
  const schedule = await getPaySchedule();
  const inMonth = (t: {
    payoutYear: number | null;
    payoutMonth: number | null;
    dueDate: Date | null;
    submittedAt?: Date | null;
  }) => {
    const m = expectedPayoutMonth(t, now, schedule);
    return m.year === year && m.month === month;
  };

  const [budget, setting, members, unfinished, recent] = await Promise.all([
    prisma.monthlyBudget.findUnique({ where: { year_month: { year, month } } }),
    getSetting(),
    prisma.user.findMany({ where: { active: true }, select: { id: true } }),
    prisma.task.findMany({
      where: { status: { in: ["TODO", "IN_PROGRESS", "REVIEW"] } },
      include: { installments: true },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    }),
    prisma.task.findMany({
      where: {
        status: "DONE",
        completedAt: { gte: monthRange(year - 1, month)[0] },
      },
      orderBy: { completedAt: "desc" },
      take: 30,
    }),
  ]);

  // 完了タスクの報酬・食事補助・経費精算・特別支給(確定済みの月は確定額)
  const payouts = (
    await Promise.all(
      members.map((m) =>
        memberMonthlyPayout(m.id, year, month, setting.defaultPayrollMethod),
      ),
    )
  ).reduce((s, p) => s + p.total, 0);
  // 完了申請中のタスクは、承認されればこの額を払うことになる
  const review = unfinished
    .filter((t) => t.status === "REVIEW" && inMonth(t))
    // 分割払いなら、この月に払う1回目の額だけ
    .reduce(
      (s, t) =>
        s + payoutSchedule(taskPayable(t), { year, month }, t.installments)[0].amount,
      0,
    );

  const openTasks = unfinished
    .filter((t) => t.status !== "REVIEW" && inMonth(t))
    .map(
      (t): PricingTask => ({
        id: t.id,
        title: t.title,
        description: t.description,
        status: t.status as "TODO" | "IN_PROGRESS",
        assigned: t.assigneeId !== null,
        dueDate: t.dueDate,
        rewardType: t.rewardType,
        fixedReward: t.fixedReward,
        deposit: t.deposit,
        unitPrice: t.unitPrice,
        quantity: t.quantity,
      }),
    );

  const total = payouts + review;
  return {
    budget: budget && {
      amount: budget.amount,
      source: budget.source,
      note: budget.note,
      updatedAt: budget.updatedAt,
    },
    committed: { payouts, review, total },
    openTasks,
    openTotal: openTasks.reduce((s, t) => s + taskAmount(t), 0),
    available: budget ? budget.amount - total : null,
    history: recent.map((t) => ({ title: t.title, amount: taskAmount(t) })),
  };
}
