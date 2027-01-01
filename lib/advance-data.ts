import "server-only";
import { prisma } from "@/lib/db";
import { computePayroll, getPaySchedule, getSetting, sumDeductions } from "@/lib/payroll";
import { addMonths, jpDay, payDateOf, scheduleApplies, type YearMonth } from "@/lib/pay-schedule";
import { advanceAvailable, daysBefore, todayJst } from "@/lib/advance";
import { formatDateTime } from "@/lib/format";
import type { AdvanceRequest, AdvanceStatus } from "@/lib/generated/prisma";

/** 何か月先の給与月まで前払いの対象にするか(今月を含む) */
const MONTHS_AHEAD = 4;

/** ある給与月について、前払いできる額 */
export type AdvanceOffer = YearMonth & {
  payDate: string;
  payDateLabel: string;
  /** 今日から支給日までの日数 */
  days: number;
  /** 終わった仕事の、その月に払う報酬 */
  earned: number;
  /** その月にすでにある天引き(振り込み済みの前払いを含む) */
  deductions: number;
  /** 申請中(振り込み待ち)の前払い */
  requested: number;
  available: number;
};

/**
 * ある給与月の前払いの上限。上限は「すでに終わった仕事(管理者が完了を承認したタスク)の、その月に払う報酬」。
 * 食事補助・経費精算・特別支給は含めない。支給日を過ぎた月、確定済みの月、手入力方式の月は対象外(null)。
 * @param excludeId この申請は「申請中」に数えない(振り込むときの再確認用)
 */
export async function advanceOffer(
  userId: string,
  pay: YearMonth,
  today: string,
  excludeId?: string,
): Promise<AdvanceOffer | null> {
  const schedule = await getPaySchedule();
  if (!scheduleApplies(schedule, pay)) return null;
  const payDate = payDateOf(schedule, pay).date;
  const days = daysBefore(today, payDate);
  if (days <= 0) return null;
  const saved = await prisma.payroll.findUnique({
    where: { userId_year_month: { userId, ...pay } },
    select: { status: true, method: true },
  });
  if (saved?.status === "CONFIRMED") return null;
  const method = saved?.method ?? (await getSetting()).defaultPayrollMethod;
  if (method === "MONTHLY_MANUAL") return null;
  const { amount: earned } = await computePayroll(userId, pay.year, pay.month, method);
  const [deductionRows, requestedRows] = await Promise.all([
    prisma.payrollDeduction.findMany({ where: { userId, ...pay }, select: { amount: true } }),
    prisma.advanceRequest.findMany({
      where: { userId, ...pay, status: "REQUESTED", ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { amount: true },
    }),
  ]);
  const deductions = sumDeductions(deductionRows);
  const requested = sumDeductions(requestedRows);
  return {
    ...pay,
    payDate,
    payDateLabel: jpDay(payDate, true),
    days,
    earned,
    deductions,
    requested,
    available: advanceAvailable(earned, deductions, requested),
  };
}

/** 今月から数か月先までの、報酬がある給与月の前払いの上限 */
export async function advanceOffers(userId: string, now: Date = new Date()): Promise<AdvanceOffer[]> {
  const today = todayJst(now);
  const first = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  const offers: AdvanceOffer[] = [];
  for (let i = 0; i < MONTHS_AHEAD; i++) {
    const o = await advanceOffer(userId, addMonths(first, i), today);
    if (o && o.earned > 0) offers.push(o);
  }
  return offers;
}

/**
 * 未精算の前払いの合計(申請中 + 振り込み済みでまだ支給日が来ていないもの)。
 * 手数料の年率は、分けて申請しても高くならないよう、この合計に今回の額を足して決める。
 */
export async function outstandingAdvance(
  userId: string,
  today: string,
  excludeId?: string,
): Promise<number> {
  const rows = await prisma.advanceRequest.findMany({
    where: {
      userId,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: [{ status: "REQUESTED" }, { status: "PAID", payDate: { gt: today } }],
    },
    select: { amount: true },
  });
  return sumDeductions(rows);
}

/** 画面に出す前払いの1件 */
export type AdvanceItem = {
  id: string;
  userName: string;
  year: number;
  month: number;
  amount: number;
  /** 承諾した手数料(上限) */
  fee: number;
  /** 振り込んだときの実際の手数料 */
  paidFee: number | null;
  payDateLabel: string;
  status: AdvanceStatus;
  requestedAt: string;
  decidedAt: string | null;
  consentText: string;
};

export function toAdvanceItem(r: AdvanceRequest & { user?: { name: string } }): AdvanceItem {
  return {
    id: r.id,
    userName: r.user?.name ?? "",
    year: r.year,
    month: r.month,
    amount: r.amount,
    fee: r.fee,
    paidFee: r.paidFee,
    payDateLabel: jpDay(r.payDate, true),
    status: r.status,
    requestedAt: formatDateTime(r.consentAt),
    decidedAt: r.decidedAt ? formatDateTime(r.decidedAt) : null,
    consentText: r.consentText,
  };
}

/** 自分の前払いの記録(新しい順) */
export async function listMyAdvances(userId: string): Promise<AdvanceItem[]> {
  const rows = await prisma.advanceRequest.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return rows.map((r) => toAdvanceItem(r));
}

/** 管理者向け: 振り込み待ちの申請と、最近の記録 */
export async function listAdvancesForAdmin(): Promise<{ waiting: AdvanceItem[]; recent: AdvanceItem[] }> {
  const [waiting, recent] = await Promise.all([
    prisma.advanceRequest.findMany({
      where: { status: "REQUESTED" },
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.advanceRequest.findMany({
      where: { status: { not: "REQUESTED" } },
      include: { user: { select: { name: true } } },
      orderBy: { updatedAt: "desc" },
      take: 20,
    }),
  ]);
  return { waiting: waiting.map(toAdvanceItem), recent: recent.map(toAdvanceItem) };
}
