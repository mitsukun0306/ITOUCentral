// 予算に合わせた自動調整の計算(DB に依存しない純粋関数)。
// 報酬の金額は変えず、「どのタスクの支給月を翌月に回せば、その月の予算に収まるか」だけを決める。

/**
 * 回す順番。先に書いてあるものから回す。
 * - OPEN_UNASSIGNED: 未完了で担当者がいない(まだ誰にも支払いの時期を約束していない)
 * - OPEN_ASSIGNED: 未完了で担当者がいる
 * - FINISHED: 完了申請中・完了済み(仕事が終わっている。支払いの期限があるので最後)
 */
export const DEFER_TIERS = ["OPEN_UNASSIGNED", "OPEN_ASSIGNED", "FINISHED"] as const;
export type DeferTier = (typeof DEFER_TIERS)[number];

export type DeferCandidate = {
  id: string;
  tier: DeferTier;
  /** その月に支払う額(遅延減額の後) */
  pay: number;
  /** false なら回せない(支払いの期限を過ぎてしまう、翌月の給与が確定済み など) */
  deferrable: boolean;
};

export type DeferPlan = {
  /** タスクの報酬に使える額 = 予算 − 動かせない支払い。マイナスのこともある */
  room: number;
  /** 今のタスクの報酬の合計 */
  payNow: number;
  /** 翌月に回すタスクの id */
  deferIds: string[];
  /** 翌月に回す額の合計 */
  deferTotal: number;
  /** 回せるものをすべて回しても、まだ超えている額 */
  shortage: number;
};

/**
 * 予算(room)に収まるよう、翌月に回すタスクを選ぶ。
 * - 収まっていれば何も回さない
 * - 担当者なし → 担当者あり(未完了) → 完了分 の順に回す。同じ段の中では渡された順
 *   (呼び出し側で「急がないもの」を先に並べる)
 * - 1件回せば足りるときは、足りる中でいちばん小さい額のタスクを選ぶ(回しすぎを減らす)
 */
export function planBudgetDefer(tasks: DeferCandidate[], room: number): DeferPlan {
  const payNow = tasks.reduce((s, t) => s + t.pay, 0);
  let over = payNow - room;
  const deferIds: string[] = [];
  for (const tier of DEFER_TIERS) {
    // 支払いが 0 円のタスクは回しても変わらないので対象にしない
    const rest = tasks.filter((t) => t.tier === tier && t.deferrable && t.pay > 0);
    while (over > 0 && rest.length > 0) {
      const enough = rest.filter((t) => t.pay >= over);
      const pick =
        enough.length > 0 ? enough.reduce((a, b) => (b.pay < a.pay ? b : a)) : rest[0];
      rest.splice(rest.indexOf(pick), 1);
      deferIds.push(pick.id);
      over -= pick.pay;
    }
  }
  const deferTotal = payNow - room - over;
  return { room, payNow, deferIds, deferTotal, shortage: Math.max(0, over) };
}

/** 成果物を受け取った日から数えて、この日数以内に支払う(フリーランス法 第4条の上限) */
export const PAY_LIMIT_DAYS = 60;

/**
 * 支払いの期限(受け取った日を1日目として60日目)を JST の "YYYY-MM-DD" で返す。
 * received は完了申請(なければ完了)の時刻。
 */
export function payDeadline(received: Date): string {
  const jst = new Date(received.getTime() + 9 * 3_600_000);
  jst.setUTCDate(jst.getUTCDate() + PAY_LIMIT_DAYS - 1);
  return jst.toISOString().slice(0, 10);
}

/** 指定月の翌月 */
export function nextMonth(year: number, month: number): { year: number; month: number } {
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}
