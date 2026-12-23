"use client";

import { useState, useTransition } from "react";
import { yen } from "@/lib/format";
import { JACKPOT, nextSpinNo } from "@/lib/roulette";
import { resetRouletteSpins, setRouletteEnabled } from "./actions";
import { RouletteStage } from "./RouletteStage";

type Odds = { amount: number; weight: number };
type Result = {
  id: string;
  name: string;
  spins: { label: string; amount: number }[];
  at: string | null;
};

export function AdminRoulette({
  enabled,
  ended,
  payoutLabel,
  odds,
  oddsPanel,
  results,
}: {
  enabled: boolean;
  ended: boolean;
  payoutLabel: string;
  odds: Odds[];
  /** 当選確率と10万円の決め方。このファイルはブラウザに配信されるため、文言ごとサーバーから渡す */
  oddsPanel: React.ReactNode;
  results: Result[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // お試し: 出したい金額("" はランダム)。demoKey を変えると最初からやり直せる
  const [demoPrize, setDemoPrize] = useState("");
  const [demoKey, setDemoKey] = useState(0);

  const total = results.reduce(
    (s, r) => s + r.spins.reduce((t, x) => t + x.amount, 0),
    0,
  );
  const open = enabled && !ended;

  const run = (fn: () => Promise<{ error?: string }>) =>
    startTransition(async () => {
      const res = await fn();
      setError(res.error ?? null);
    });

  const demoDraw = async () => {
    let amount = Number(demoPrize);
    if (!amount) {
      let r = Math.random() * odds.reduce((s, o) => s + o.weight, 0);
      amount = (odds.find((o) => (r -= o.weight) < 0) ?? odds[0]).amount;
    }
    return { ok: true as const, amount, spinNo: 1 };
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">クリスマス抽選(管理)</h1>

      {error && (
        <p className="text-sm text-red-600 bg-red-50 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      <div className="bg-white rounded-xl border border-gray-200 p-5 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <p className="font-semibold">
            {ended ? "終了しました" : open ? "開催中" : "準備中(メンバーには非表示)"}
          </p>
          <p className="text-sm text-gray-500 mt-1">
            12月31日 23:59 に自動で終了します。{payoutLabel}。
          </p>
        </div>
        {!ended && (
          <button
            disabled={pending}
            onClick={() => {
              if (
                !enabled &&
                !window.confirm(
                  "ルーレットを開始します。メンバーのメニューに表示され、当選額は実際に給与へ加算されます。よろしいですか?",
                )
              )
                return;
              run(() => setRouletteEnabled(!enabled));
            }}
            className={`rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-60 ${
              enabled
                ? "border border-gray-300 hover:bg-gray-50"
                : "bg-brand text-white hover:bg-brand-dark"
            }`}
          >
            {enabled ? "いったん停止する" : "ルーレットを開始する"}
          </button>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-semibold">抽選結果</h2>
          <p className="text-sm text-gray-500">
            支給合計 <span className="font-semibold text-gray-900">{yen(total)}</span>
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-400 border-b border-gray-100">
                <th className="px-4 py-2 font-medium">メンバー</th>
                <th className="px-4 py-2 font-medium">結果</th>
                <th className="px-4 py-2 font-medium text-right">合計</th>
                <th className="px-4 py-2 font-medium">日時</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.id} className="border-b border-gray-50">
                  <td className="px-4 py-2 font-medium whitespace-nowrap">{r.name}</td>
                  <td className="px-4 py-2 text-gray-600">
                    {r.spins.length === 0
                      ? "まだ回していません"
                      : r.spins
                          .map((s) => `${s.label} ${yen(s.amount)}`)
                          .join(" / ")}
                    {!ended &&
                      nextSpinNo(r.spins.map((s) => s.amount)) === 2 &&
                      "(2回目が残っています)"}
                  </td>
                  <td className="px-4 py-2 text-right font-semibold whitespace-nowrap">
                    {r.spins.length > 0
                      ? yen(r.spins.reduce((s, x) => s + x.amount, 0))
                      : "-"}
                  </td>
                  <td className="px-4 py-2 text-gray-500 whitespace-nowrap">{r.at ?? "-"}</td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {r.spins.length > 0 && !ended && (
                      <button
                        disabled={pending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `${r.name} さんの結果を取り消しますか?もう一度最初から回せるようになります。`,
                            )
                          )
                            run(() => resetRouletteSpins(r.id));
                        }}
                        className="text-red-600 text-xs hover:underline disabled:opacity-60"
                      >
                        取り消し
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {oddsPanel}

      <div className="space-y-3">
        <div className="flex items-end gap-3 flex-wrap">
          <div>
            <h2 className="font-semibold">演出のお試し</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              記録も給与への加算もされません。何度でも試せます。
            </p>
          </div>
          <label className="text-sm ml-auto flex items-center gap-2">
            出す金額
            <select
              value={demoPrize}
              onChange={(e) => {
                setDemoPrize(e.target.value);
                setDemoKey((k) => k + 1);
              }}
              className="border border-gray-300 rounded-lg px-3 py-2 bg-white"
            >
              <option value="">ランダム</option>
              {[...odds.map((o) => o.amount), JACKPOT].map((a) => (
                <option key={a} value={a}>
                  {yen(a)}
                </option>
              ))}
            </select>
          </label>
          <button
            onClick={() => setDemoKey((k) => k + 1)}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm hover:bg-gray-50"
          >
            最初からやり直す
          </button>
        </div>
        <RouletteStage
          key={demoKey}
          initialAmounts={[]}
          closedMessage={null}
          payoutLabel="お試しのため、給与には加算されません"
          draw={demoDraw}
        />
      </div>
    </div>
  );
}
