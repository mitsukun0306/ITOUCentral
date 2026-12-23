import "server-only";
import { randomInt } from "node:crypto";
import { CONSOLATION_PRIZE } from "@/lib/roulette";

// 当選確率はメンバーに開示しない方針。server-only にしてブラウザへの混入をビルドエラーで防ぐ。

/** 10万円以外の賞と当たりやすさ(合計 1000 = 1あたり 0.1%)。10万円は確率ではなく1人を選ぶ */
export const ROULETTE_ODDS = [
  { amount: CONSOLATION_PRIZE, weight: 450 },
  { amount: 2_000, weight: 200 },
  { amount: 3_000, weight: 170 },
  { amount: 5_000, weight: 120 },
  { amount: 7_777, weight: 46 },
  { amount: 10_000, weight: 10 },
  { amount: 30_000, weight: 3 },
  { amount: 50_000, weight: 1 },
];

const TOTAL_WEIGHT = ROULETTE_ODDS.reduce((s, p) => s + p.weight, 0);

/** 確率に従って賞を1つ選ぶ */
export function drawPrize(): number {
  let r = randomInt(TOTAL_WEIGHT);
  for (const p of ROULETTE_ODDS) {
    if (r < p.weight) return p.amount;
    r -= p.weight;
  }
  return CONSOLATION_PRIZE;
}

/** 配列からランダムに1つ選ぶ */
export function pickOne<T>(items: T[]): T {
  return items[randomInt(items.length)];
}

/** 管理者画面用の確率表示(例: "0.3%") */
export function rateLabel(weight: number): string {
  return `${Math.round((weight / TOTAL_WEIGHT) * 1000) / 10}%`;
}

/** 1人あたりの平均支給額(復活チャンスの2回目を含む。10万円の枠は除く) */
export function expectedPerPerson(): number {
  const once =
    ROULETTE_ODDS.reduce((s, p) => s + p.amount * p.weight, 0) / TOTAL_WEIGHT;
  return Math.round(once * (1 + ROULETTE_ODDS[0].weight / TOTAL_WEIGHT));
}
