"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { yen } from "@/lib/format";
import { JACKPOT, ROULETTE, nextSpinNo } from "@/lib/roulette";
import { lockCampaign, rouletteEnded } from "@/lib/roulette-campaign";
import { drawPrize, pickOne } from "@/lib/roulette-draw";

export type SpinResult =
  | { ok: true; amount: number; spinNo: number }
  | { ok: false; error: string };

export type RouletteActionResult = { error?: string };

const PAYROLL_LOCKED = `${ROULETTE.payoutYear}年${ROULETTE.payoutMonth}月の給与が確定済みのため、`;

async function payoutConfirmed(userId: string): Promise<boolean> {
  const p = await prisma.payroll.findUnique({
    where: {
      userId_year_month: {
        userId,
        year: ROULETTE.payoutYear,
        month: ROULETTE.payoutMonth,
      },
    },
    select: { status: true },
  });
  return p?.status === "CONFIRMED";
}

/** ルーレットを回す。当選額はサーバーで決めて保存し、画面はその結果に合わせて演出するだけ */
export async function spinRoulette(): Promise<SpinResult> {
  const user = await requireUser();
  if (user.role === "ADMIN") {
    return { ok: false, error: "管理者は本番の抽選に参加できません" };
  }
  if (rouletteEnded()) {
    return { ok: false, error: "ルーレットの開催期間は終了しました" };
  }
  if (await payoutConfirmed(user.id)) {
    return {
      ok: false,
      error: `${PAYROLL_LOCKED}回せません。管理者に連絡してください`,
    };
  }

  const result = await prisma.$transaction<SpinResult>(async (tx) => {
    const campaign = await lockCampaign(tx);
    if (!campaign?.enabled) {
      return { ok: false, error: "ルーレットはただいま準備中です" };
    }
    const mine = campaign.spins.filter((s) => s.userId === user.id);
    const spinNo = nextSpinNo(mine.map((s) => s.amount));
    if (!spinNo) return { ok: false, error: "すでに回し終わっています" };

    // 10万円は確率ではなく「まだ回していないメンバーの中からランダムに選んだ1人」に必ず出す。
    // 選んだ人が無効化・削除された場合は選び直す。
    let jackpotUserId: string | null = null;
    if (!campaign.spins.some((s) => s.amount === JACKPOT)) {
      const spun = new Set(campaign.spins.map((s) => s.userId));
      const members = await tx.user.findMany({
        where: { role: "MEMBER", active: true },
        select: { id: true },
      });
      const candidates = members.map((m) => m.id).filter((id) => !spun.has(id));
      jackpotUserId = campaign.jackpotUserId;
      if (!jackpotUserId || !candidates.includes(jackpotUserId)) {
        jackpotUserId =
          candidates.length > 0 ? pickOne(candidates) : null;
        await tx.rouletteCampaign.update({
          where: { id: ROULETTE.id },
          data: { jackpotUserId },
        });
      }
    }

    const amount = jackpotUserId === user.id ? JACKPOT : drawPrize();
    await tx.rouletteSpin.create({
      data: { campaignId: ROULETTE.id, userId: user.id, spinNo, amount },
    });
    return { ok: true, amount, spinNo };
  });

  if (result.ok) {
    await logAudit(
      user,
      "クリスマスルーレット",
      `${result.spinNo}回目 ${yen(result.amount)}`,
    );
    revalidatePath("/payroll");
    revalidatePath("/dashboard");
  }
  return result;
}

/** 開催 / 準備中の切り替え */
export async function setRouletteEnabled(
  enabled: boolean,
): Promise<RouletteActionResult> {
  const admin = await requireUser();
  if (admin.role !== "ADMIN") return { error: "権限がありません" };
  await prisma.rouletteCampaign.upsert({
    where: { id: ROULETTE.id },
    update: { enabled },
    create: { id: ROULETTE.id, enabled },
  });
  await logAudit(admin, enabled ? "ルーレットを開始" : "ルーレットを停止");
  revalidatePath("/christmas");
  return {};
}

/** 指定メンバーの抽選結果を取り消し、もう一度最初から回せるようにする */
export async function resetRouletteSpins(
  userId: string,
): Promise<RouletteActionResult> {
  const admin = await requireUser();
  if (admin.role !== "ADMIN") return { error: "権限がありません" };
  if (rouletteEnded()) {
    return { error: "開催期間が終わったため取り消せません" };
  }
  if (await payoutConfirmed(userId)) {
    return { error: `${PAYROLL_LOCKED}取り消せません(先に確定解除してください)` };
  }
  const spins = await prisma.$transaction(async (tx) => {
    const campaign = await lockCampaign(tx);
    const mine = campaign?.spins.filter((s) => s.userId === userId) ?? [];
    await tx.rouletteSpin.deleteMany({
      where: { campaignId: ROULETTE.id, userId },
    });
    // 10万円の当選を取り消したら、次に誰かが回すときに当選者を選び直す
    if (mine.some((s) => s.amount === JACKPOT)) {
      await tx.rouletteCampaign.update({
        where: { id: ROULETTE.id },
        data: { jackpotUserId: null },
      });
    }
    return mine;
  });
  if (spins.length === 0) return { error: "抽選結果が見つかりません" };
  const member = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true },
  });
  await logAudit(
    admin,
    "ルーレットの結果を取り消し",
    `${member?.name ?? "不明"} ${spins.map((s) => yen(s.amount)).join(" + ")}`,
  );
  revalidatePath("/christmas");
  revalidatePath("/payroll");
  return {};
}
