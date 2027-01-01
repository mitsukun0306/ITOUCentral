"use client";

import { useState, useTransition } from "react";
import type { AdvanceItem } from "@/lib/advance-data";
import { yen } from "@/lib/format";
import {
  payAdvance,
  rejectAdvance,
  revertAdvance,
  type AdvanceState,
} from "@/app/(app)/payroll/advance-actions";

const STATUS: Record<AdvanceItem["status"], string> = {
  REQUESTED: "振り込み待ち",
  PAID: "振り込み済み",
  REJECTED: "断った",
  CANCELED: "取り下げ・取り消し",
};

/** 管理者向け: メンバーが承諾して申請した前払いを、振り込んで記録する(記録したときに天引きを作る) */
export function AdminAdvances({
  waiting,
  recent,
  feeEnabled,
}: {
  waiting: AdvanceItem[];
  recent: AdvanceItem[];
  feeEnabled: boolean;
}) {
  const [busy, start] = useTransition();
  const [state, setState] = useState<AdvanceState>({});
  if (waiting.length === 0 && recent.length === 0 && !state.ok && !state.error) return null;
  const run = (fn: () => Promise<AdvanceState>) => start(async () => setState(await fn()));
  const btn =
    "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-gray-50 disabled:opacity-50";

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-3">
      <div>
        <h2 className="font-semibold">前払い</h2>
        <p className="text-xs text-gray-500 mt-1">
          メンバーが手数料・受取額・天引き額を承諾して申請したものです。振り込んだあとに「振り込みを記録」を押すと、その月の給与に天引きを登録します。
          {feeEnabled
            ? "手数料は振り込みを記録した日で計算し直し、本人が承諾した額を超えません。"
            : "手数料はオフ(0円)です。"}
        </p>
      </div>
      {state.error && (
        <p className="text-sm text-red-600 bg-red-50 rounded-md px-3 py-2">{state.error}</p>
      )}
      {state.ok && (
        <p className="text-sm text-green-700 bg-green-50 rounded-md px-3 py-2">{state.ok}</p>
      )}
      {waiting.length > 0 && (
        <ul className="space-y-2">
          {waiting.map((i) => (
            <li key={i.id} className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 space-y-2">
              <p className="font-medium">
                {i.userName}: {i.year}年{i.month}月分から {yen(i.amount)}
              </p>
              <p className="text-xs text-gray-600">
                {i.requestedAt} に承諾して申請 / 支給日 {i.payDateLabel} / 手数料は最大 {yen(i.fee)}
                (振り込む額は {yen(i.amount - i.fee)} 以上)
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  className={btn}
                  onClick={() => {
                    if (
                      window.confirm(
                        `${i.userName} さんへの前払いを振り込みましたか?\n記録すると、${i.year}年${i.month}月分の給与に ${yen(i.amount)} の天引きを登録します。`,
                      )
                    ) {
                      run(() => payAdvance(i.id));
                    }
                  }}
                >
                  振り込みを記録(天引きを登録)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={btn}
                  onClick={() => run(() => rejectAdvance(i.id))}
                >
                  断る
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {recent.length > 0 && (
        <details className="text-sm" open={waiting.length === 0}>
          <summary className="cursor-pointer text-gray-700">前払いの記録(最近の{recent.length}件)</summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {recent.map((i) => (
              <li key={i.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">
                    {i.userName}: {i.year}年{i.month}月分 {yen(i.amount)} / {STATUS[i.status]}
                  </p>
                  <p className="text-xs text-gray-600">
                    {i.requestedAt} に本人が承諾
                    {i.status === "PAID" &&
                      ` / ${i.decidedAt} に記録(振込 ${yen(i.amount - (i.paidFee ?? 0))}・手数料 ${yen(i.paidFee ?? 0)})`}
                  </p>
                </div>
                {i.status === "PAID" && (
                  <button
                    type="button"
                    disabled={busy}
                    className={btn}
                    onClick={() => {
                      if (
                        window.confirm(
                          "振り込みの記録を取り消して、天引きを消しますか?(実際には振り込まなかった場合に使います)",
                        )
                      ) {
                        run(() => revertAdvance(i.id));
                      }
                    }}
                  >
                    記録を取り消す
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
