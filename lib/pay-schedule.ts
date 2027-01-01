// 給与の締め日と支給日のルール(DB に依存しない純粋関数)。
//
// 用語:
// - 支給月: 給与の「◯年◯月分」。その月の支給日に払う給与のこと(Payroll.year/month、Task.payoutYear/Month)。
// - 締め日: この日までに終わった仕事(食事・経費の承認も同じ)を、次の支給日に払う、という区切りの日。
//
// 既定は「月末締め・翌月25日払い」: 1月1日〜1月31日に終わった仕事は、2月分の給与として2月25日に払う。
// 支給日が銀行の休み(土日・祝日・年末年始)なら、前の営業日に払う。
//
// ルールの開始(from)より前の日付は、それまでの数え方(その日の暦の月 = 支給月)のまま扱う。
import { addDays, previousBusinessDay, toYmd, weekday } from "@/lib/jp-holidays";

export type YearMonth = { year: number; month: number };

export type PaySchedule = {
  /** 締め日(1〜28)。0 は月末 */
  closingDay: number;
  /** 支給日(1〜28)。0 は月末 */
  payDay: number;
  /** true: 締めた月の翌月に払う / false: 締めた月のうちに払う */
  payNextMonth: boolean;
  /** このルールを使い始める時刻。これより前の日付は「暦の月 = 支給月」 */
  from: Date;
};

/** 月末締め・翌月25日払い(2027年1月1日から) */
export const DEFAULT_PAY_SCHEDULE: PaySchedule = {
  closingDay: 0,
  payDay: 25,
  payNextMonth: true,
  from: new Date("2027-01-01T00:00:00+09:00"),
};

/** フリーランス法の上限(受け取った日を1日目として60日目まで) */
export const PAY_LIMIT_DAYS = 60;

const JST_OFFSET = 9 * 3_600_000;

/** Date を JST の暦日 "YYYY-MM-DD" に */
export function jstYmd(d: Date): string {
  return new Date(d.getTime() + JST_OFFSET).toISOString().slice(0, 10);
}
const jstStart = (ymd: string) => new Date(`${ymd}T00:00:00+09:00`);
const parts = (ymd: string) => ({
  year: Number(ymd.slice(0, 4)),
  month: Number(ymd.slice(5, 7)),
  day: Number(ymd.slice(8, 10)),
});

export function addMonths(m: YearMonth, n: number): YearMonth {
  const k = m.year * 12 + (m.month - 1) + n;
  return { year: Math.floor(k / 12), month: (k % 12) + 1 };
}
const ymKey = (m: YearMonth) => m.year * 12 + m.month;

/** その月の末日 */
function lastDay({ year, month }: YearMonth): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
/** 月のうちの日(0 は月末)を暦日に */
function dayIn(m: YearMonth, day: number): string {
  return toYmd(m.year, m.month, day === 0 ? lastDay(m) : day);
}

/** 設定値として正しいか。だめなら理由を返す */
export function scheduleError(s: Pick<PaySchedule, "closingDay" | "payDay" | "payNextMonth">): string | null {
  const ok = (n: number) => Number.isInteger(n) && n >= 0 && n <= 28;
  if (!ok(s.closingDay)) return "締め日は 1〜28日 か 月末 を選んでください";
  if (!ok(s.payDay)) return "支給日は 1〜28日 か 月末 を選んでください";
  if (!s.payNextMonth) {
    const afterClosing = s.closingDay !== 0 && (s.payDay === 0 || s.payDay > s.closingDay);
    if (!afterClosing) return "当月払いにするときは、支給日を締め日より後の日にしてください";
  }
  return null;
}

/** 締めた月(締め日がある月)→ 支給月 */
const payMonthOfClosing = (s: PaySchedule, closing: YearMonth) =>
  s.payNextMonth ? addMonths(closing, 1) : closing;
const closingMonthOfPay = (s: PaySchedule, pay: YearMonth) =>
  s.payNextMonth ? addMonths(pay, -1) : pay;

/** その支給月がこのルールの対象か(ルールを使い始めた月より前の支給月は対象外) */
export function scheduleApplies(s: PaySchedule, pay: YearMonth): boolean {
  const start = parts(jstYmd(s.from));
  return ymKey(pay) >= ymKey(start);
}

/**
 * ある日(仕事を受け取った日・食事の日・経費を承認した日)が、どの支給月の給与になるか。
 */
export function payrollMonthOf(s: PaySchedule, at: Date): YearMonth {
  const { year, month, day } = parts(jstYmd(at));
  if (at.getTime() < s.from.getTime()) return { year, month };
  const closing =
    s.closingDay === 0 || day <= s.closingDay ? { year, month } : addMonths({ year, month }, 1);
  return payMonthOfClosing(s, closing);
}

/** 締めの対象期間(JST の暦日。end はその日を含む) */
export function closingPeriod(s: PaySchedule, pay: YearMonth): { start: string; end: string } {
  const closing = closingMonthOfPay(s, pay);
  const end = dayIn(closing, s.closingDay);
  const start =
    s.closingDay === 0 ? toYmd(closing.year, closing.month, 1) : addDays(dayIn(addMonths(closing, -1), s.closingDay), 1);
  return { start, end };
}

/**
 * その支給月に入る日付の範囲([開始, 終了) の Date)。検索条件に使う。
 * ルールの開始をまたぐ月は、前の数え方の分と新しい数え方の分の2つになることがある。
 */
export function payrollRanges(s: PaySchedule, pay: YearMonth): [Date, Date][] {
  const ranges: [Date, Date][] = [];
  const from = s.from.getTime();
  // 前の数え方: 暦の月 = 支給月(ルールの開始より前の日付だけ)
  const oldStart = jstStart(toYmd(pay.year, pay.month, 1)).getTime();
  const next = addMonths(pay, 1);
  const oldEnd = Math.min(jstStart(toYmd(next.year, next.month, 1)).getTime(), from);
  if (oldStart < oldEnd) ranges.push([new Date(oldStart), new Date(oldEnd)]);
  // 新しい数え方: 締めの対象期間(ルールの開始以後の日付だけ)
  const p = closingPeriod(s, pay);
  const newStart = Math.max(jstStart(p.start).getTime(), from);
  const newEnd = jstStart(addDays(p.end, 1)).getTime();
  if (newStart < newEnd) ranges.push([new Date(newStart), new Date(newEnd)]);
  return ranges;
}

/** 支給日(銀行の休みなら前の営業日)。nominal はずらす前の日 */
export function payDateOf(s: PaySchedule, pay: YearMonth): { date: string; nominal: string } {
  const nominal = dayIn(pay, s.payDay);
  return { date: previousBusinessDay(nominal), nominal };
}

/** ある日に受け取った仕事を、支給月の指定なしで払う日 */
export function payDateFor(s: PaySchedule, received: Date): string {
  return payDateOf(s, payrollMonthOf(s, received)).date;
}

/** 受け取った日を1日目として、payDate は何日目か */
export function daysUntilPay(received: Date, payDate: string): number {
  const a = Date.parse(`${jstYmd(received)}T00:00:00Z`);
  const b = Date.parse(`${payDate}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000) + 1;
}

/** 受け取りから支給までの最長の日数(締めの期間の初日に受け取った場合。休日の前倒しは数えない) */
export function maxDaysToPay(s: Pick<PaySchedule, "closingDay" | "payDay" | "payNextMonth">): number {
  const full: PaySchedule = { ...s, from: new Date(0) };
  let max = 0;
  for (let i = 0; i < 24; i++) {
    const pay = addMonths({ year: 2027, month: 1 }, i);
    const { start } = closingPeriod(full, pay);
    max = Math.max(max, daysUntilPay(jstStart(start), payDateOf(full, pay).nominal));
  }
  return max;
}

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

/** "2027-02-25" → "2月25日(木)"。withYear で年もつける */
export function jpDay(ymd: string, withYear = false): string {
  const { year, month, day } = parts(ymd);
  return `${withYear ? `${year}年` : ""}${month}月${day}日(${WEEK[weekday(ymd)]})`;
}

const dayLabel = (day: number) => (day === 0 ? "月末" : `${day}日`);

/** 「月末締め・翌月25日払い」 */
export function scheduleLabel(s: Pick<PaySchedule, "closingDay" | "payDay" | "payNextMonth">): string {
  return `${dayLabel(s.closingDay)}締め・${s.payNextMonth ? "翌月" : "当月"}${dayLabel(s.payDay)}払い`;
}

/** 画面に出す、その支給月の締め日・支給日 */
export type PayMonthInfo = {
  /** ルールの対象の月か。false なら日付は出さない(ルールを決める前の月) */
  applies: boolean;
  label: string;
  /** 締めの対象期間。ルールの切り替えで対象の日がない月は null */
  period: { start: string; end: string } | null;
  payDate: string;
  /** 休日のために前倒しした場合の、もとの支給日 */
  movedFrom: string | null;
};

export function payMonthInfo(s: PaySchedule, pay: YearMonth): PayMonthInfo {
  const { date, nominal } = payDateOf(s, pay);
  const p = closingPeriod(s, pay);
  const hasNewRange = jstStart(addDays(p.end, 1)).getTime() > s.from.getTime();
  return {
    applies: scheduleApplies(s, pay),
    label: scheduleLabel(s),
    period: hasNewRange ? { start: p.start < jstYmd(s.from) ? jstYmd(s.from) : p.start, end: p.end } : null,
    payDate: date,
    movedFrom: date === nominal ? null : nominal,
  };
}
