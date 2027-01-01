"use client";

import { useActionState, useState, useTransition } from "react";
import { MonthNav } from "@/components/MonthNav";
import { yen } from "@/lib/format";
import {
  saveBudget,
  importBudgetFromYorisoi,
  generateProposal,
  applyProposalItem,
  type PricingState,
} from "./actions";

type Budget = {
  amount: number;
  source: "MANUAL" | "YORISOI";
  note: string | null;
  updatedAt: string;
};

type TaskRow = {
  id: string;
  title: string;
  status: "TODO" | "IN_PROGRESS";
  assigned: boolean;
  amount: number;
  detail: string;
};

type ProposalRow = {
  taskId: string;
  title: string;
  before: number;
  amount: number;
  defer: boolean;
  reason: string;
  /** 今の報酬額。タスクが未完了でなくなった・消えた場合は null */
  current: number | null;
  assigned: boolean;
  inProgress: boolean;
};

type Proposal = {
  id: string;
  byAi: boolean;
  createdAt: string;
  budget: number;
  summary: string;
  items: ProposalRow[];
};

const initial: PricingState = {};

function Notice({ state }: { state: PricingState }) {
  if (state.error) {
    return (
      <p className="text-sm text-red-600 bg-red-50 rounded-md px-3 py-2">
        {state.error}
      </p>
    );
  }
  if (state.ok) {
    return (
      <p className="text-sm text-green-700 bg-green-50 rounded-md px-3 py-2">
        {state.ok}
      </p>
    );
  }
  return null;
}

const signed = (v: number) => (v > 0 ? `+${yen(v)}` : v < 0 ? `−${yen(-v)}` : "±0");

export function PricingAdvisor({
  year,
  month,
  yorisoiReady,
  aiReady,
  budget,
  committed,
  available,
  openTotal,
  tasks,
  proposal,
}: {
  year: number;
  month: number;
  yorisoiReady: boolean;
  aiReady: boolean;
  budget: Budget | null;
  committed: { payouts: number; review: number; total: number };
  available: number | null;
  openTotal: number;
  tasks: TaskRow[];
  proposal: Proposal | null;
}) {
  const [saveState, saveAction, saving] = useActionState(saveBudget, initial);
  const [importState, importAction, importing] = useActionState(
    importBudgetFromYorisoi,
    initial,
  );
  const [genState, genAction, generating] = useActionState(
    generateProposal,
    initial,
  );
  const [applying, startApply] = useTransition();
  const [applyState, setApplyState] = useState<PricingState>({});
  const [applyingId, setApplyingId] = useState<string | null>(null);

  const gap = available === null ? null : available - openTotal;
  const monthFields = (
    <>
      <input type="hidden" name="year" value={year} />
      <input type="hidden" name="month" value={month} />
    </>
  );

  const apply = (taskId: string) => {
    if (!proposal) return;
    setApplyingId(taskId);
    startApply(async () => {
      setApplyState(await applyProposalItem(proposal.id, taskId));
      setApplyingId(null);
    });
  };

  const proposedTotal = proposal
    ? proposal.items.filter((i) => !i.defer).reduce((s, i) => s + i.amount, 0)
    : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">料金提案AI</h1>
          <p className="text-sm text-gray-500 mt-1">
            今月の予算の中で、タスクの報酬をいくらにするとよいかを提案します。反映するかどうかは、タスクごとに管理者が決めます。
          </p>
        </div>
        <MonthNav year={year} month={month} basePath="/pricing" />
      </div>

      {/* 1. 予算 */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">
            1. {year}年{month}月の予算
          </h2>
          {budget && (
            <span className="text-xs text-gray-500">
              {budget.source === "YORISOI" ? "Yorisoi から取得" : "手入力"} ・{" "}
              {budget.updatedAt} 更新
            </span>
          )}
        </div>
        {budget ? (
          <div>
            <p className="text-3xl font-bold tabular-nums">{yen(budget.amount)}</p>
            {budget.note && (
              <p className="text-xs text-gray-500 mt-1">{budget.note}</p>
            )}
          </div>
        ) : (
          <p className="text-sm text-gray-500">
            まだ設定されていません。Yorisoi から取得するか、金額を入力してください。
          </p>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <form action={importAction} className="rounded-lg border border-gray-200 p-4 space-y-2">
            {monthFields}
            <p className="text-sm font-medium">Yorisoi から取得</p>
            <p className="text-xs text-gray-500">
              Yorisoi の「期間の終わりまでに使える残り」から、これからの生活費の予想を引いた金額だけを受け取ります。前の期間の赤字や黒字は持ち越しません。収入や明細は受け取りません。
            </p>
            <button
              type="submit"
              disabled={!yorisoiReady || importing}
              className="rounded-lg bg-brand text-white px-4 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
            >
              {importing ? "取得中..." : "Yorisoi から取得"}
            </button>
            {!yorisoiReady && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
                Yorisoi との接続がまだ設定されていません。それまでは右の欄から金額を入力してください。
              </p>
            )}
            <Notice state={importState} />
          </form>

          <form action={saveAction} className="rounded-lg border border-gray-200 p-4 space-y-2">
            {monthFields}
            <label className="block">
              <span className="block text-sm font-medium">金額を入力</span>
              <span className="block text-xs text-gray-500 mb-2">
                今月、開発部の報酬に使ってよい上限額(円)です。
              </span>
              <input
                name="amount"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                defaultValue={budget?.amount ?? ""}
                key={budget?.amount ?? "none"}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand"
              />
            </label>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
            >
              {saving ? "保存中..." : "この金額で保存"}
            </button>
            <Notice state={saveState} />
          </form>
        </div>
      </section>

      {/* 2. 見通し */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <h2 className="font-semibold">2. 収支の見通し</h2>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <Figure label="予算" value={budget ? yen(budget.amount) : "未設定"} />
          <Figure
            label="支払いが決まっている額"
            value={yen(committed.total)}
            hint={`完了分など ${yen(committed.payouts)} / 完了申請中 ${yen(committed.review)}`}
          />
          <Figure
            label="未完了タスクに使える額"
            value={available === null ? "—" : yen(available)}
            tone={available !== null && available < 0 ? "bad" : undefined}
          />
          <Figure
            label="未完了タスクの報酬の合計"
            value={yen(openTotal)}
            hint={`${tasks.length}件`}
          />
        </dl>
        {gap !== null && (
          <p
            className={`text-sm rounded-md px-3 py-2 ${
              gap < 0
                ? "text-red-700 bg-red-50"
                : "text-green-700 bg-green-50"
            }`}
          >
            {gap < 0
              ? `このままだと ${yen(-gap)} 足りません。`
              : `このままで予算に収まります(余裕 ${yen(gap)})。`}
          </p>
        )}
        <p className="text-xs text-gray-500">
          「支払いが決まっている額」は、完了したタスクの報酬・食事補助・経費精算・特別支給と、完了申請中のタスクの報酬の合計です。未完了タスクは、支給月の指定があればその月、無ければ期限の日(過ぎていれば今日)を締め日で区切って決まる支給月に数えます。
        </p>

        {tasks.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-gray-600">
              未完了タスクの一覧を見る({tasks.length}件)
            </summary>
            <ul className="mt-2 divide-y divide-gray-100">
              {tasks.map((t) => (
                <li key={t.id} className="py-2 flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block break-words">{t.title}</span>
                    <span className="block text-xs text-gray-500">
                      {t.status === "IN_PROGRESS" ? "進行中" : "未着手"} ・{" "}
                      {t.assigned ? "担当者あり" : "担当者なし"} ・ {t.detail}
                    </span>
                  </span>
                  <span className="tabular-nums shrink-0">{yen(t.amount)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* 3. 提案 */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <h2 className="font-semibold">3. 料金の提案</h2>
        <form action={genAction} className="space-y-2">
          {monthFields}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              name="useAi"
              value="1"
              disabled={!aiReady || !budget || tasks.length === 0 || generating}
              className="rounded-lg bg-brand text-white px-5 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
            >
              {generating ? "考えています..." : "AIに提案してもらう"}
            </button>
            <button
              type="submit"
              name="useAi"
              value="0"
              disabled={!budget || tasks.length === 0 || generating}
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
            >
              計算だけで案を作る(AIを使わない)
            </button>
          </div>
          <p className="text-xs text-gray-500">
            AIには、予算の金額とタスクの題名・説明・現在の報酬額を送ります(メンバーの名前は送りません)。1回ごとに数円〜十数円ほどの利用料がかかります。1分ほどかかることがあります。
          </p>
          {!budget && (
            <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
              ボタンを押せない理由: {year}年{month}月の予算がまだ設定されていません。上の「1. 予算」で金額を保存してください。
            </p>
          )}
          {tasks.length === 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
              ボタンを押せない理由: {year}年{month}月に支払う見込みの未完了タスク(未着手・進行中)が0件です。完了申請中・完了のタスク、支給月がほかの月のタスク、期限が来月以降のタスクは数えません。タスクを追加するか、上の「‹ ›」でタスクがある月に切り替えてください。
            </p>
          )}
          {!aiReady && (
            <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
              AIのAPIキー(ANTHROPIC_API_KEY)がまだ設定されていません。それまでは「計算だけで案を作る」が使えます。
            </p>
          )}
          <Notice state={genState} />
        </form>

        {proposal && (
          <div className="space-y-3 border-t border-gray-100 pt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">
                {proposal.byAi ? "AIの提案" : "計算だけで作った案"}
              </p>
              <span className="text-xs text-gray-500">
                {proposal.createdAt} 作成 ・ 予算 {yen(proposal.budget)} のとき
              </span>
            </div>
            <p className="text-sm bg-gray-50 rounded-md px-3 py-2 whitespace-pre-wrap">
              {proposal.summary}
            </p>
            {budget && budget.amount !== proposal.budget && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
                この提案のあとに予算が変わっています。提案を作り直してください。
              </p>
            )}
            <Notice state={applyState} />

            <ul className="divide-y divide-gray-100">
              {proposal.items.map((i) => {
                const diff = i.amount - i.before;
                const gone = i.current === null;
                const changed = !gone && i.current !== i.before;
                const applied = !gone && !i.defer && i.current === i.amount && diff !== 0;
                return (
                  <li key={i.taskId} className="py-3 space-y-1">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <span className="min-w-0 font-medium break-words">{i.title}</span>
                      <span className="tabular-nums text-sm shrink-0">
                        {i.defer ? (
                          <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-xs">
                            来月に回す提案
                          </span>
                        ) : (
                          <>
                            {yen(i.before)} → <b>{yen(i.amount)}</b>{" "}
                            <span
                              className={
                                diff < 0
                                  ? "text-red-600"
                                  : diff > 0
                                    ? "text-green-700"
                                    : "text-gray-400"
                              }
                            >
                              ({signed(diff)})
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                    <p className="text-sm text-gray-600">{i.reason}</p>
                    {!i.defer && diff < 0 && i.assigned && !gone && (
                      <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
                        {i.inProgress ? "進行中のタスクです。" : "担当者が決まっているタスクです。"}
                        すでに伝えた報酬を下げるには、本人の合意が必要です。合意なしの減額は、フリーランス法などで禁止されている場合があります。
                      </p>
                    )}
                    <div className="flex items-center gap-3">
                      {gone ? (
                        <span className="text-xs text-gray-400">
                          このタスクは完了したか、対象から外れました
                        </span>
                      ) : applied ? (
                        <span className="text-xs text-green-700">反映済み</span>
                      ) : changed ? (
                        <span className="text-xs text-gray-400">
                          提案のあとに報酬が変わりました(今は {yen(i.current!)})
                        </span>
                      ) : i.defer ? (
                        <span className="text-xs text-gray-500">
                          回す場合は、タスク画面で支給月や期限を変えてください
                        </span>
                      ) : diff === 0 ? (
                        <span className="text-xs text-gray-400">変更なし</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => apply(i.taskId)}
                          disabled={applying}
                          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-gray-50 disabled:opacity-50"
                        >
                          {applying && applyingId === i.taskId
                            ? "反映中..."
                            : "この金額をタスクに反映"}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="text-sm text-right tabular-nums">
              提案どおりにした場合の合計: <b>{yen(proposedTotal)}</b>
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

function Figure({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "bad";
}) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd
        className={`text-lg font-semibold tabular-nums ${tone === "bad" ? "text-red-600" : ""}`}
      >
        {value}
      </dd>
      {hint && <dd className="text-xs text-gray-500">{hint}</dd>}
    </div>
  );
}
