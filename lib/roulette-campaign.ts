import "server-only";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma";
import { logAudit } from "@/lib/audit";
import { yen } from "@/lib/format";
import { getSetting, memberMonthlyPayout } from "@/lib/payroll";
import { JACKPOT, ROULETTE } from "@/lib/roulette";
import { pickOne } from "@/lib/roulette-draw";

export function rouletteEnded(now: Date = new Date()): boolean {
  return now >= ROULETTE.endsAt;
}

export async function isRouletteEnabled(): Promise<boolean> {
  const c = await prisma.rouletteCampaign.findUnique({
    where: { id: ROULETTE.id },
    select: { enabled: true },
  });
  return c?.enabled ?? false;
}

/**
 * サイドバーにメニューを出すか。メンバーは開催中のみ、
 * 管理者は準備・結果確認のため支給月の翌月末まで表示する。
 */
export async function showRouletteMenu(user: {
  role: string;
}): Promise<boolean> {
  const now = new Date();
  if (user.role === "ADMIN") {
    const { payoutYear: y, payoutMonth: m } = ROULETTE;
    return now < new Date(Date.UTC(y, m + 1, 1) - 9 * 60 * 60 * 1000);
  }
  if (rouletteEnded(now)) return false;
  try {
    return await isRouletteEnabled();
  } catch (e) {
    // 全ページ共通のレイアウトから呼ぶため、失敗してもメニューを隠すだけにする
    console.error("showRouletteMenu failed", e);
    return false;
  }
}

/** 開催設定の行をロックし、同時に操作されても1件ずつ処理する(二重抽選・10万円の重複防止) */
export async function lockCampaign(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT 1 FROM "RouletteCampaign" WHERE "id" = ${ROULETTE.id} FOR UPDATE`;
  return tx.rouletteCampaign.findUnique({
    where: { id: ROULETTE.id },
    include: { spins: { orderBy: { spinNo: "asc" } } },
  });
}

/** ルーレットは回されたのに、10万円の当選者がまだいない状態か */
async function jackpotUnsettled(): Promise<boolean> {
  const where = { campaignId: ROULETTE.id };
  const [spins, won] = await Promise.all([
    prisma.rouletteSpin.count({ where }),
    prisma.rouletteSpin.count({ where: { ...where, amount: JACKPOT } }),
  ]);
  return spins > 0 && won === 0;
}

/**
 * 10万円の当選予定者が期間中に回さなかった場合の繰り上げ当選。
 * 回した人のうち、その時点の支給月の見込み支給額(天引き前・ルーレット分を除く)が
 * 一番小さい人に10万円を加算する。同額の人が複数いればその中からランダム。
 *
 * 専用のジョブ実行環境が無いため、期間終了後に給与を表示・確定するタイミングで実行する。
 */
export async function settleJackpotIfNeeded(): Promise<void> {
  if (!rouletteEnded() || !(await jackpotUnsettled())) return;

  const spinners = await prisma.user.findMany({
    where: {
      active: true,
      rouletteSpins: { some: { campaignId: ROULETTE.id } },
    },
    select: { id: true, name: true },
  });
  if (spinners.length === 0) return;

  const { defaultPayrollMethod } = await getSetting();
  const pays = await Promise.all(
    spinners.map(async (u) => {
      const p = await memberMonthlyPayout(
        u.id,
        ROULETTE.payoutYear,
        ROULETTE.payoutMonth,
        defaultPayrollMethod,
      );
      return { ...u, pay: p.total - p.bonus };
    }),
  );
  const min = Math.min(...pays.map((p) => p.pay));
  const lowest = pays.filter((p) => p.pay === min);
  const winner = pickOne(lowest);

  const created = await prisma.$transaction(async (tx) => {
    const campaign = await lockCampaign(tx);
    if (campaign?.spins.some((s) => s.amount === JACKPOT)) return false;
    await tx.rouletteSpin.create({
      data: {
        campaignId: ROULETTE.id,
        userId: winner.id,
        spinNo: 3,
        amount: JACKPOT,
      },
    });
    return true;
  });
  if (created) {
    await logAudit(
      { id: "system", name: "システム(自動)" },
      "ルーレット10万円の繰り上げ当選",
      `${winner.name}(${ROULETTE.payoutMonth}月分の見込み支給額 ${yen(min)}・同額 ${lowest.length}人 / ${spinners.length}人中)`,
    );
  }
}

/** 当選額を加算する月の給与を、まだ確定してはいけない場合にその理由を返す */
export async function rouletteConfirmBlock(
  year: number,
  month: number,
): Promise<string | null> {
  if (year !== ROULETTE.payoutYear || month !== ROULETTE.payoutMonth) return null;
  if (rouletteEnded()) return null;
  if ((await isRouletteEnabled()) || (await jackpotUnsettled())) {
    return "クリスマスルーレットの期間中は、当選額を加算する月の給与を確定できません(1月1日以降に確定してください)";
  }
  return null;
}
