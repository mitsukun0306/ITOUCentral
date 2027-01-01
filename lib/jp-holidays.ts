// 日本の祝日と、銀行の営業日の判定(DB に依存しない純粋関数)。
// 日付はすべて JST の暦日 "YYYY-MM-DD" で扱う。
//
// 注意: 春分の日・秋分の日は、前年2月に官報で公表されて正式に決まる。
// ここでは天文計算の近似式(1980〜2099年)で求めているので、まれに1日ずれる可能性がある。
// 臨時の祝日(即位の日など)や祝日法の改正も、コードを直すまで反映されない。

const pad = (n: number) => String(n).padStart(2, "0");
export const toYmd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** "YYYY-MM-DD" を UTC 0時の Date に(暦日の計算用。時刻としては使わない) */
const utc = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const fromUtc = (d: Date) => d.toISOString().slice(0, 10);

/** 暦日を n 日ずらす */
export function addDays(ymd: string, n: number): string {
  const d = utc(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUtc(d);
}

/** 曜日(0 = 日曜 … 6 = 土曜) */
export const weekday = (ymd: string) => utc(ymd).getUTCDay();

/** その月の第 n 月曜日 */
function nthMonday(y: number, m: number, n: number): string {
  const first = weekday(toYmd(y, m, 1));
  const day = 1 + ((8 - first) % 7) + (n - 1) * 7;
  return toYmd(y, m, day);
}

/** 振替休日・国民の休日を入れる前の「国民の祝日」 */
function baseHolidays(y: number): Set<string> {
  const k = y - 1980;
  const leap = Math.floor(k / 4);
  const spring = Math.floor(20.8431 + 0.242194 * k - leap);
  const autumn = Math.floor(23.2488 + 0.242194 * k - leap);
  return new Set([
    toYmd(y, 1, 1), // 元日
    nthMonday(y, 1, 2), // 成人の日
    toYmd(y, 2, 11), // 建国記念の日
    toYmd(y, 2, 23), // 天皇誕生日
    toYmd(y, 3, spring), // 春分の日
    toYmd(y, 4, 29), // 昭和の日
    toYmd(y, 5, 3), // 憲法記念日
    toYmd(y, 5, 4), // みどりの日
    toYmd(y, 5, 5), // こどもの日
    nthMonday(y, 7, 3), // 海の日
    toYmd(y, 8, 11), // 山の日
    nthMonday(y, 9, 3), // 敬老の日
    toYmd(y, 9, autumn), // 秋分の日
    nthMonday(y, 10, 2), // スポーツの日
    toYmd(y, 11, 3), // 文化の日
    toYmd(y, 11, 23), // 勤労感謝の日
  ]);
}

const cache = new Map<number, Set<string>>();

/** その年の祝日(振替休日・国民の休日を含む)。2020年以降の祝日法を前提にしている */
export function holidaysOf(y: number): Set<string> {
  const hit = cache.get(y);
  if (hit) return hit;
  const base = baseHolidays(y);
  const all = new Set(base);
  // 振替休日: 祝日が日曜なら、その後の最初の「祝日でない日」
  for (const h of base) {
    if (weekday(h) !== 0) continue;
    let d = addDays(h, 1);
    while (base.has(d)) d = addDays(d, 1);
    all.add(d);
  }
  // 国民の休日: 前の日と次の日が祝日で、日曜でも祝日でもない日
  for (const h of base) {
    const mid = addDays(h, 1);
    if (!all.has(mid) && weekday(mid) !== 0 && base.has(addDays(mid, 1))) all.add(mid);
  }
  cache.set(y, all);
  return all;
}

export const isHoliday = (ymd: string) => holidaysOf(Number(ymd.slice(0, 4))).has(ymd);

/** 銀行が休みの日か(土日・祝日・12月31日〜1月3日) */
export function isBankClosed(ymd: string): boolean {
  const w = weekday(ymd);
  if (w === 0 || w === 6) return true;
  const md = ymd.slice(5);
  if (md === "12-31" || md === "01-02" || md === "01-03") return true;
  return isHoliday(ymd);
}

/** その日が銀行の休みなら、前の営業日にずらす */
export function previousBusinessDay(ymd: string): string {
  let d = ymd;
  while (isBankClosed(d)) d = addDays(d, -1);
  return d;
}
