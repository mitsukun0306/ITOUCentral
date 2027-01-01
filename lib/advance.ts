// 報酬の前払いの手数料と上限(DB に依存しない純粋関数)。
//
// 前払い: すでに終わった仕事の報酬を、支給日より前に受け取ること。受け取った額は、その給与月の給与から天引きして精算する。
// 本人が手数料・受取額・天引き額を見て承諾した申請だけを扱う。
//
// 手数料の決まり(オンのときだけ。既定はオフ = 0円):
// - 支給日まで 5日以内は無料
// - それより前は、利息制限法の上限の年率を、支給日までの日数で日割りした額(1円未満切り捨て)。
//   手数料は先に引いて振り込むので、受け取る額を元本として上限に収める(同法 第2条)
//   未精算の前払いの合計(今回を含む)が 10万円未満 = 年20% / 100万円未満 = 年18% / それ以上 = 年15%
// - 名目を問わず、これより高い手数料は取れない(振込手数料などを別に足さない)
import { jstYmd } from "@/lib/pay-schedule";

/** 支給日までこの日数以内なら手数料なし */
export const ADVANCE_FREE_DAYS = 5;
/** 前払いの最低額(円) */
export const ADVANCE_MIN = 1000;
/** 前払いの精算として作る天引きの項目名 */
export const ADVANCE_DEDUCTION_LABEL = "前払いの精算";

/** 利息制限法 第1条の上限の年率(%)。principal は未精算の前払いの合計(今回を含む) */
export function advanceRatePercent(principal: number): number {
  if (principal < 100_000) return 20;
  if (principal < 1_000_000) return 18;
  return 15;
}

/** today から payDate まで何日あるか(どちらも "YYYY-MM-DD"。同じ日なら 0) */
export function daysBefore(today: string, payDate: string): number {
  return Math.round(
    (Date.parse(`${payDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export type AdvanceFee = {
  /** 手数料(円) */
  fee: number;
  /** 受け取る額 = 前払い額 − 手数料 */
  receive: number;
  /** 支給日までの日数 */
  days: number;
  /** 使った年率(%)。無料のときは 0 */
  ratePercent: number;
  /** 無料の理由。手数料がかかるときは null */
  freeReason: "off" | "within-free-days" | null;
};

/**
 * 前払いの手数料。
 * @param amount 前払い額(円)
 * @param outstanding すでにある未精算の前払いの合計(今回を含めない)
 * @param today 受け取る日(JST の暦日)
 * @param payDate 精算する給与月の支給日
 * @param enabled 手数料を取る設定か
 */
export function advanceFee(p: {
  amount: number;
  outstanding: number;
  today: string;
  payDate: string;
  enabled: boolean;
}): AdvanceFee {
  const days = daysBefore(p.today, p.payDate);
  const free = (freeReason: AdvanceFee["freeReason"]): AdvanceFee => ({
    fee: 0,
    receive: p.amount,
    days,
    ratePercent: 0,
    freeReason,
  });
  if (!p.enabled) return free("off");
  if (days <= ADVANCE_FREE_DAYS) return free("within-free-days");
  const ratePercent = advanceRatePercent(Math.max(0, p.outstanding) + p.amount);
  // うるう年にかかる期間は 366日で割る(上限を超えない側に倒す)
  const y1 = Number(p.today.slice(0, 4));
  const y2 = Number(p.payDate.slice(0, 4));
  const yearDays = isLeap(y1) || isLeap(y2) ? 366 : 365;
  // 手数料は前払い額から先に引いて振り込む(利息の天引き)。この場合の上限は、
  // 前払い額ではなく「実際に受け取る額」を元本として計算する(利息制限法 第2条)。
  //   fee <= (amount - fee) × 率 × 日数 / 年の日数
  //   → fee <= amount × 率 × 日数 / (100 × 年の日数 + 率 × 日数)
  // 率の区分は前払い額の合計で決める(受け取る額より大きいので、率が高くなる側には倒れない)。
  const fee = Math.floor(
    (p.amount * ratePercent * days) / (100 * yearDays + ratePercent * days),
  );
  return { fee, receive: p.amount - fee, days, ratePercent, freeReason: null };
}

/** 前払いできる上限 = 終わった仕事のその月の報酬 − その月の天引き − 申請中の前払い */
export function advanceAvailable(earned: number, deductions: number, requested: number): number {
  return Math.max(0, earned - deductions - requested);
}

/** 申請額として正しいか。だめなら理由を返す */
export function advanceAmountError(amount: number, available: number): string | null {
  if (!Number.isInteger(amount)) return "前払い額は整数(円)で入力してください";
  if (amount < ADVANCE_MIN) return `前払い額は ${ADVANCE_MIN.toLocaleString("ja-JP")}円 以上にしてください`;
  if (amount > available) return `前払いできるのは ${available.toLocaleString("ja-JP")}円 までです`;
  return null;
}

const y = (n: number) => `${n.toLocaleString("ja-JP")}円`;

/** 本人が承諾する条件の文面(申請と一緒にそのまま保存する) */
export function advanceConsentText(p: {
  year: number;
  month: number;
  amount: number;
  payDate: string;
  fee: AdvanceFee;
}): string {
  const feeLine =
    p.fee.fee > 0
      ? `手数料は最大 ${y(p.fee.fee)}(受け取る額に対して年${p.fee.ratePercent}%を、支給日までの${p.fee.days}日で日割りした額まで)。振り込みが遅くなった分だけ手数料は下がり、これより上がることはありません。`
      : "手数料は 0円 です。";
  return [
    `${p.year}年${p.month}月分の報酬のうち ${y(p.amount)} を、支給日(${p.payDate})より前に受け取ります。`,
    feeLine,
    `受け取る額は ${y(p.fee.receive)} 以上です。`,
    `${p.year}年${p.month}月分の給与から ${y(p.amount)} を天引きして精算することを承諾します。`,
  ].join("\n");
}

export const todayJst = (now: Date = new Date()) => jstYmd(now);
