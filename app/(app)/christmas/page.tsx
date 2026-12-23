import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatDateTime, yen } from "@/lib/format";
import { JACKPOT, ROULETTE } from "@/lib/roulette";
import {
  isRouletteEnabled,
  rouletteEnded,
  settleJackpotIfNeeded,
} from "@/lib/roulette-campaign";
import {
  ROULETTE_ODDS,
  expectedPerPerson,
  rateLabel,
} from "@/lib/roulette-draw";
import { AdminRoulette } from "./AdminRoulette";
import { MemberRoulette } from "./MemberRoulette";

const PAYOUT_LABEL = `当選額は${ROULETTE.payoutYear}年${ROULETTE.payoutMonth}月の給与に加算されます`;

const SPIN_LABEL: Record<number, string> = {
  1: "1回目",
  2: "2回目",
  3: "繰り上げ",
};

export default async function ChristmasPage() {
  const user = await requireUser();
  await settleJackpotIfNeeded();
  const enabled = await isRouletteEnabled();
  const ended = rouletteEnded();

  if (user.role !== "ADMIN") {
    // 当選確率・10万円の決め方・ほかの人の結果は渡さない
    const spins = await prisma.rouletteSpin.findMany({
      where: { campaignId: ROULETTE.id, userId: user.id },
      orderBy: { spinNo: "asc" },
      select: { spinNo: true, amount: true },
    });
    return (
      <MemberRoulette
        initialAmounts={spins.filter((s) => s.spinNo <= 2).map((s) => s.amount)}
        bonusAmount={spins
          .filter((s) => s.spinNo > 2)
          .reduce((sum, s) => sum + s.amount, 0)}
        closedMessage={
          ended
            ? "ルーレットの開催期間は終了しました"
            : enabled
              ? null
              : "ただいま準備中です。もうしばらくお待ちください"
        }
        payoutLabel={PAYOUT_LABEL}
      />
    );
  }

  const [members, spins] = await Promise.all([
    prisma.user.findMany({
      where: { role: "MEMBER", active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.rouletteSpin.findMany({
      where: { campaignId: ROULETTE.id },
      orderBy: { spinNo: "asc" },
      include: { user: { select: { name: true } } },
    }),
  ]);
  // 無効化されたメンバーも、回した記録があれば結果に出す
  const names = new Map(members.map((m) => [m.id, m.name]));
  for (const s of spins) names.set(s.userId, s.user.name);

  return (
    <AdminRoulette
      enabled={enabled}
      ended={ended}
      payoutLabel={PAYOUT_LABEL}
      odds={ROULETTE_ODDS}
      oddsPanel={<OddsPanel memberCount={members.length} />}
      results={[...names].map(([id, name]) => {
        const mine = spins.filter((s) => s.userId === id);
        return {
          id,
          name,
          spins: mine.map((s) => ({ label: SPIN_LABEL[s.spinNo], amount: s.amount })),
          at: mine.length > 0 ? formatDateTime(mine[mine.length - 1].createdAt) : null,
        };
      })}
    />
  );
}

/** 当選確率と10万円の決め方(管理者のみ)。メンバーに届くコードに含めないようサーバーで描画する */
function OddsPanel({ memberCount }: { memberCount: number }) {
  const others = Math.max(0, memberCount - 1);
  const expected = expectedPerPerson();
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <h2 className="font-semibold">当選確率(管理者だけに表示)</h2>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-sm">
        {ROULETTE_ODDS.map((o) => (
          <div key={o.amount} className="rounded-lg border border-gray-200 px-3 py-2">
            <dt className="text-xs text-gray-500">{yen(o.amount)}</dt>
            <dd className="font-semibold">{rateLabel(o.weight)}</dd>
          </div>
        ))}
      </dl>
      <ul className="text-xs text-gray-500 mt-3 space-y-1 list-disc pl-4">
        <li>
          {yen(JACKPOT)} は確率ではなく、メンバーの中からランダムに選んだ1人に必ず出ます。選ばれた人は管理者にも表示しません。
        </li>
        <li>
          選ばれた人が12月中に回さなかった場合は、回した人のうち{ROULETTE.payoutMonth}
          月分の見込み支給額(天引き前・ルーレット分を除く)が一番小さい人に自動で加算します。同額ならその中からランダムです。
        </li>
        <li>
          支給総額の目安: {yen(JACKPOT)} + 平均 {yen(expected)} × 残り{others}人 = 約{" "}
          {yen(JACKPOT + expected * others)}
        </li>
      </ul>
    </div>
  );
}
