"use client";

import { useActionState, useState, useTransition } from "react";
import { yen } from "@/lib/format";
import type { BudgetDeferView, DeferRow } from "@/lib/budget-adjust-data";
import type { PricingState } from "./actions";
import { runBudgetDefer, deferFinishedTask } from "./adjust-actions";

const TIER_ORDER: DeferRow["tier"][] = ["OPEN_UNASSIGNED", "OPEN_ASSIGNED", "FINISHED"];

const TIER_LABEL: Record<DeferRow["tier"], string> = {
  OPEN_UNASSIGNED: "未完了・担当者なし",
  OPEN_ASSIGNED: "未完了・担当者あり",
  FINISHED: "完了分",
};

function Notice({ state }: { state: PricingState }) {
  if (!state.error && !state.ok) return null;
  return (
    <p
      className={`text-sm rounded-md px-3 py-2 ${
        state.error ? "text-red-600 bg-red-50" : "text-green-700 bg-green-50"
      }`}
    >
      {state.error ?? state.ok}
    </p>
  );
}

const jpDate = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return `${y}年${m}月${d}日`;
};

export function BudgetAdjust({
  year,
  month,
  view,
}: {
  year: number;
  month: number;
  view: BudgetDeferView;
}) {
  const [runState, runAction, running] = useActionState(runBudgetDefer, {});
  const [moving, startMove] = useTransition();
  const [moveState, setMoveState] = useState<PricingState>({});

  const { budget, fixed, room, payNow, deferTotal, shortage, rows, next } = view;
  const over = room === null ? 0 : Math.max(0, payNow - room);
  const nextLabel = `${next.year}年${next.month}月`;
  // 回す順(担当者なし → 担当者あり → 完了分)に並べる
  const picked = rows
    .filter((r) => r.defer)
    .sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
  const bulk = picked.filter((r) => r.tier !== "FINISHED");
  const finished = picked.filter((r) => r.tier === "FINISHED");
  const blocked = rows.filter((r) => r.blocked && r.pay > 0);
  const nextAfter = next.expected + deferTotal;

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
      <div>
        <h2 className="font-semibold">4. 予算に合わせた自動調整</h2>
        <p className="text-sm text-gray-500 mt-1">
          タスクの報酬の合計が予算を超えるとき、報酬の金額は変えずに、支給月を翌月に回すタスクを自動で選びます。担当者がいないタスク、担当者がいる未完了タスク、完了分の順に選びます。
        </p>
      </div>

      {budget === null || room === null ? (
        <p className="text-sm text-gray-500">先に「1. 予算」を設定してください。</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <Figure label="予算" value={yen(budget)} />
            <Figure
              label="動かせない支払い"
              value={yen(fixed)}
              hint="確定済みの給与・食事補助・経費精算・特別支給"
            />
            <Figure label="タスクの報酬に使える額" value={yen(room)} bad={room < 0} />
            <Figure
              label="今のタスクの報酬の合計"
              value={yen(payNow)}
              hint={`${rows.length}件(完了分を含む)`}
              bad={over > 0}
            />
          </dl>

          {over === 0 ? (
            <p className="text-sm rounded-md px-3 py-2 text-green-700 bg-green-50">
              予算に収まっています。調整は必要ありません。
            </p>
          ) : (
            <p className="text-sm rounded-md px-3 py-2 text-red-700 bg-red-50">
              {yen(over)} 超えています。
              {picked.length > 0
                ? `下の ${picked.length}件(${yen(deferTotal)})を ${nextLabel} に回す案です。`
                : "回せるタスクがありません。"}
              {shortage > 0 &&
                ` すべて回しても ${yen(shortage)} 足りません。予算を見直すか、動かせない支払いを確認してください。`}
            </p>
          )}

          {picked.length > 0 && (
            <>
              <ul className="divide-y divide-gray-100">
                {picked.map((r) => (
                  <li key={r.taskId} className="py-3 space-y-1">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block font-medium break-words">{r.title}</span>
                        <span className="block text-xs text-gray-500">
                          {TIER_LABEL[r.tier]}
                          {r.assigneeName && ` ・ ${r.assigneeName}`}
                        </span>
                      </span>
                      <span className="tabular-nums text-sm shrink-0">
                        {yen(r.pay)}{" "}
                        <span className="text-gray-500">
                          {year}年{month}月 → <b>{nextLabel}</b>
                        </span>
                      </span>
                    </div>
                    {r.tier === "FINISHED" && (
                      <div className="flex flex-wrap items-center gap-3">
                        {r.deadline && (
                          <span className="text-xs text-amber-700">
                            仕事は終わっています。{jpDate(r.deadline)}
                            までに支払う必要があります(受け取りから60日以内)。すでに本人に伝えた支払日がある場合は、この日より前でも、その支払日を過ぎると支払いの遅れになります。
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={moving}
                          onClick={() =>
                            startMove(async () => {
                              setMoveState(await deferFinishedTask(year, month, r.taskId));
                            })
                          }
                          className="rounded-lg border border-gray-300 bg-white px-3 py-1 text-xs font-medium hover:bg-gray-50 disabled:opacity-50"
                        >
                          支払日を確認したうえで {nextLabel} に回す
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <Notice state={moveState} />

              <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm">
                <p>
                  回したあとの {nextLabel} の支払い見込み:{" "}
                  <b className="tabular-nums">{yen(nextAfter)}</b>
                  <span className="text-gray-500">
                    (いまの見込み {yen(next.expected)} + 回す分 {yen(deferTotal)})
                  </span>
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {next.budget === null
                    ? `${nextLabel} の予算はまだ設定されていません。回した分は翌月の支払いに積み上がるので、翌月の予算を決めるときに確認してください。`
                    : nextAfter > next.budget
                      ? `${nextLabel} の予算(${yen(next.budget)})を ${yen(nextAfter - next.budget)} 超えます。不足を先送りしているだけになっていないか確認してください。`
                      : `${nextLabel} の予算(${yen(next.budget)})に収まります。`}
                </p>
              </div>
            </>
          )}

          {over > 0 && blocked.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-gray-600">
                回せないタスク({blocked.length}件)
              </summary>
              <ul className="mt-2 divide-y divide-gray-100">
                {blocked.map((r) => (
                  <li key={r.taskId} className="py-2">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words">{r.title}</span>
                      <span className="tabular-nums shrink-0">{yen(r.pay)}</span>
                    </span>
                    <span className="block text-xs text-gray-500">
                      {r.blocked}
                      {r.deadline && `(期限 ${jpDate(r.deadline)})`}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {over > 0 && (
            <form action={runAction} className="space-y-2">
              <input type="hidden" name="year" value={year} />
              <input type="hidden" name="month" value={month} />
              <button
                type="submit"
                disabled={bulk.length === 0 || running}
                className="rounded-lg bg-brand text-white px-5 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
              >
                {running
                  ? "調整中..."
                  : `未完了タスク ${bulk.length}件を ${nextLabel} に回す`}
              </button>
              <p className="text-xs text-gray-500">
                報酬の金額は変わりません。担当者にすでに支払日を伝えているタスクは、その支払日を過ぎないか確認してください(従業員がいる発注者は、決めた支払日を過ぎるとフリーランス法の支払遅延になります)。担当者がいるタスクは、支給月が変わることをおてがみBOXで本人に知らせます。元に戻すときは、タスク画面で支給月を変更してください。
                {finished.length > 0 &&
                  " 完了分は支払いの期限があるため、まとめては回しません。上の一覧から1件ずつ回せます。"}
              </p>
              <Notice state={runState} />
            </form>
          )}
        </>
      )}
    </section>
  );
}

function Figure({
  label,
  value,
  hint,
  bad,
}: {
  label: string;
  value: string;
  hint?: string;
  bad?: boolean;
}) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className={`text-lg font-semibold tabular-nums ${bad ? "text-red-600" : ""}`}>
        {value}
      </dd>
      {hint && <dd className="text-xs text-gray-500">{hint}</dd>}
    </div>
  );
}
