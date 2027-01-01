import "server-only";
import { prisma } from "@/lib/db";
import { yen } from "@/lib/format";
import type { PaySchedule } from "@/lib/pay-schedule";
import {
  basePayoutMonth,
  computePayroll,
  getPaySchedule,
  getSetting,
  sumDeductions,
  taskPayable,
  type YearMonth,
} from "@/lib/payroll";
import { expectedPayoutMonth } from "@/lib/pricing";
import { taskAmount } from "@/lib/reward";
import type { PayoutChangeRequest, Task } from "@/lib/generated/prisma";

export type SplitPart = YearMonth & { amount: number };

export const isFinished = (t: Pick<Task, "status">) =>
  t.status === "DONE" || t.status === "REVIEW";

/** いまの支払いの前提: 払う額と、もとの支給月 */
export function payoutBasis(
  task: Task,
  schedule: PaySchedule,
): { amount: number; base: YearMonth } {
  return {
    amount: isFinished(task) ? taskPayable(task) : taskAmount(task),
    base:
      task.status === "DONE"
        ? basePayoutMonth(task, schedule)
        : expectedPayoutMonth(task, new Date(), schedule),
  };
}

export const addMonths = (m: YearMonth, n: number): YearMonth => {
  const k = m.year * 12 + (m.month - 1) + n;
  return { year: Math.floor(k / 12), month: (k % 12) + 1 };
};

export const ymLabel = (m: YearMonth) => `${m.year}年${m.month}月`;

/** 額を count 回に等分する(端数は1回目に寄せる)。返すのは 1回目の額と、2回目以降 */
export function equalSplit(
  amount: number,
  base: YearMonth,
  count: number,
): { first: number; later: SplitPart[] } {
  const each = Math.floor(amount / count);
  const later = Array.from({ length: count - 1 }, (_, i) => ({
    ...addMonths(base, i + 1),
    amount: each,
  }));
  return { first: amount - each * (count - 1), later };
}

/** 指定した月のうち、その人の給与がすでに確定している月 */
export async function confirmedAmong(
  userId: string,
  months: YearMonth[],
): Promise<YearMonth[]> {
  if (months.length === 0) return [];
  const found = await prisma.payroll.findMany({
    where: {
      userId,
      status: "CONFIRMED",
      OR: months.map((m) => ({ year: m.year, month: m.month })),
    },
    select: { year: true, month: true },
  });
  return found;
}

/** お願いの内容を、人が読める1文にする(画面・操作ログ用) */
export function describeChange(
  r: Pick<
    PayoutChangeRequest,
    "kind" | "amount" | "fromYear" | "fromMonth" | "toYear" | "toMonth" | "parts"
  >,
): string {
  const from = { year: r.fromYear, month: r.fromMonth };
  if (r.kind === "DEFER") {
    return `支給月を ${ymLabel(from)} → ${ymLabel({ year: r.toYear!, month: r.toMonth! })} に変更(${yen(r.amount)}、金額は変わりません)`;
  }
  const later = (r.parts as SplitPart[] | null) ?? [];
  const first = r.amount - later.reduce((s, p) => s + p.amount, 0);
  const list = [{ ...from, amount: first }, ...later]
    .map((p) => `${ymLabel(p)} ${yen(p.amount)}`)
    .join(" / ");
  return `${yen(r.amount)} を ${later.length + 1}回に分けて支払い(${list}、合計は変わりません)`;
}

/**
 * お願いをいま反映できるか確かめる。できないときは理由を返す。
 * (お願いのあとに金額・担当者・支給月が変わった、関係する月の給与が確定した など)
 */
export async function changeBlocker(
  r: PayoutChangeRequest,
  task: Task,
): Promise<string | null> {
  if (task.assigneeId !== r.userId) return "このタスクの担当者が変わっています";
  const now = payoutBasis(task, await getPaySchedule());
  if (now.amount !== r.amount) return "お願いのあとに、このタスクの報酬が変わっています";
  if (now.base.year !== r.fromYear || now.base.month !== r.fromMonth) {
    return "お願いのあとに、このタスクの支給月が変わっています";
  }
  if (r.kind === "SPLIT" && !isFinished(task)) return "このタスクは完了していません";
  const months = [
    now.base,
    ...(r.kind === "DEFER"
      ? [{ year: r.toYear!, month: r.toMonth! }]
      : ((r.parts as SplitPart[] | null) ?? []).map((p) => ({ year: p.year, month: p.month }))),
  ];
  const locked = await confirmedAmong(r.userId, months);
  if (locked.length > 0) {
    return `${locked.map(ymLabel).join("・")}の給与はすでに確定しています`;
  }
  // 前払いを受けた(申請した)月から報酬を動かすと、天引きが報酬を超えてしまう
  if (task.status === "DONE") {
    const leaving =
      r.kind === "DEFER"
        ? r.amount
        : ((r.parts as SplitPart[] | null) ?? []).reduce((s, p) => s + p.amount, 0);
    const shortage = await advanceShortage(r.userId, now.base, leaving);
    if (shortage) return shortage;
  }
  return null;
}

/**
 * ある月の報酬を leaving 円だけ後の月へ動かすと、その月の前払い(振り込み済みの天引き・申請中)を
 * 残りの報酬でまかなえなくなるか。なるなら理由を返す。前払いがない月は対象外。
 */
export async function advanceShortage(
  userId: string,
  month: YearMonth,
  leaving: number,
): Promise<string | null> {
  const advances = await prisma.advanceRequest.findMany({
    where: { userId, ...month, status: { in: ["REQUESTED", "PAID"] } },
    select: { amount: true, status: true },
  });
  if (advances.length === 0) return null;
  const saved = await prisma.payroll.findUnique({
    where: { userId_year_month: { userId, ...month } },
    select: { method: true },
  });
  const method = saved?.method ?? (await getSetting()).defaultPayrollMethod;
  const { amount: earned } = await computePayroll(userId, month.year, month.month, method);
  const deductions = sumDeductions(
    await prisma.payrollDeduction.findMany({ where: { userId, ...month }, select: { amount: true } }),
  );
  const requested = sumDeductions(advances.filter((a) => a.status === "REQUESTED"));
  if (earned - leaving >= deductions + requested) return null;
  return `${ymLabel(month)}分の報酬から前払い(${yen(sumDeductions(advances))})を受けている、または申請しているため、この変更をすると天引きが報酬を超えます`;
}

/** お願いの内容をタスクに反映する(トランザクションの中で呼ぶ操作の配列を返す) */
export function applyChangeOps(r: PayoutChangeRequest) {
  if (r.kind === "DEFER") {
    return [
      prisma.task.update({
        where: { id: r.taskId },
        data: {
          payoutYear: r.toYear,
          payoutMonth: r.toMonth,
          ...(r.newDueDate ? { dueDate: r.newDueDate } : {}),
        },
      }),
    ];
  }
  const later = (r.parts as SplitPart[] | null) ?? [];
  return [
    // 1回目を払う月を固定する(あとで完了月がずれても、約束した月のままにする)
    prisma.task.update({
      where: { id: r.taskId },
      data: { payoutYear: r.fromYear, payoutMonth: r.fromMonth },
    }),
    prisma.taskInstallment.deleteMany({ where: { taskId: r.taskId } }),
    prisma.taskInstallment.createMany({
      data: later.map((p) => ({
        taskId: r.taskId,
        year: p.year,
        month: p.month,
        amount: p.amount,
      })),
    }),
  ];
}
