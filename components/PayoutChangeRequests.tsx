"use client";

import { useState, useTransition } from "react";
import type { PayoutChangeItem } from "@/lib/budget-adjust-data";
import {
  respondPayoutChange,
  type PayoutChangeState,
} from "@/app/(app)/payroll/payout-change-actions";

const RESULT: Record<PayoutChangeItem["status"], string> = {
  PENDING: "返事待ち",
  AGREED: "承諾しました",
  DECLINED: "承諾しませんでした",
  CANCELED: "取り下げ・無効",
};

/** 自分あての「支払いの変更(先送り・分割)のお願い」と、これまでの返事の記録 */
export function PayoutChangeRequests({ items }: { items: PayoutChangeItem[] }) {
  const [busy, start] = useTransition();
  const [state, setState] = useState<PayoutChangeState>({});
  const pending = items.filter((i) => i.status === "PENDING");
  const history = items.filter((i) => i.status === "AGREED" || i.status === "DECLINED");
  if (items.length === 0 && !state.ok && !state.error) return null;

  const respond = (id: string, agree: boolean) =>
    start(async () => setState(await respondPayoutChange(id, agree)));
  const btn =
    "rounded-lg border border-gray-300 bg-white px-4 py-1.5 text-sm font-medium hover:bg-gray-50 disabled:opacity-50";

  return (
    <div className="space-y-3">
      {(pending.length > 0 || state.ok || state.error) && (
        <div className="bg-amber-50 rounded-xl border border-amber-200 p-5 space-y-3">
          {pending.length > 0 && (
            <div>
              <h2 className="font-semibold">支払いの変更のお願い</h2>
              <p className="text-sm text-gray-700 mt-1">
                開発部の予算の都合で、下のタスクの報酬を支払う時期の変更をお願いしています。報酬の金額は変わりません。承諾するかどうかは自由です。承諾しない場合は元の予定のままで、不利益な扱いを受けることはありません。
              </p>
            </div>
          )}
          {state.error && (
            <p className="text-sm text-red-600 bg-red-50 rounded-md px-3 py-2">{state.error}</p>
          )}
          {state.ok && (
            <p className="text-sm text-green-700 bg-green-50 rounded-md px-3 py-2">{state.ok}</p>
          )}
          <ul className="space-y-2">
            {pending.map((i) => (
              <li
                key={i.id}
                className="bg-white rounded-lg border border-amber-100 px-4 py-3 space-y-2"
              >
                <p className="font-medium break-words">{i.title}</p>
                <p className="text-sm">
                  {i.text}
                  {i.newDueDate && ` / タスクの期限を ${i.newDueDate} に変更`}
                </p>
                <p className="text-xs text-gray-500">{i.createdAt} にお願い</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => respond(i.id, false)}
                    className={btn}
                  >
                    承諾しない(元の予定のまま)
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`「${i.title}」\n${i.text}\n\nこの変更を承諾しますか?`)) {
                        respond(i.id, true);
                      }
                    }}
                    className={btn}
                  >
                    承諾する
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {history.length > 0 && (
        <details className="bg-white rounded-xl border border-gray-200 px-4 py-3 text-sm">
          <summary className="cursor-pointer text-gray-700">
            支払いの変更の記録({history.length}件)
          </summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {history.map((i) => (
              <li key={i.id} className="py-2">
                <p className="font-medium break-words">{i.title}</p>
                <p className="text-xs text-gray-600">
                  {i.text}
                  {i.newDueDate && ` / タスクの期限を ${i.newDueDate} に変更`}
                </p>
                <p className="text-xs text-gray-400">
                  {i.decidedAt} に{RESULT[i.status]}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
