// クリスマス特別ルーレットの公開情報(クライアントコンポーネントからも使う)。
// ブラウザに配信されるため、当選確率や10万円の決め方はここに書かないこと(lib/roulette-draw.ts に置く)。

/** 開催情報。来年また開催するときは id・期間・支給月を変えると、全員がもう一度回せる */
export const ROULETTE = {
  id: "christmas-2026",
  /** この時刻(JST 2027-01-01 0:00)を過ぎると回せなくなる = 12月中のみ */
  endsAt: new Date("2027-01-01T00:00:00+09:00"),
  /** 当選額を加算する給与月 */
  payoutYear: 2027,
  payoutMonth: 1,
};

export const JACKPOT = 100_000;

/** 最低賞。1回目がこれだった人は「復活チャンス」でもう1回まわせる */
export const CONSOLATION_PRIZE = 1_000;

/** 次に回せる回(1 / 2)。回し終わっていれば null。1回目が最低賞の人だけ2回目がある */
export function nextSpinNo(amounts: number[]): 1 | 2 | null {
  if (amounts.length === 0) return 1;
  if (amounts.length === 1 && amounts[0] === CONSOLATION_PRIZE) return 2;
  return null;
}
