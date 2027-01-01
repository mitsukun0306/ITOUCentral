"use client";

import { useActionState, useState, useTransition } from "react";
import { yen } from "@/lib/format";
import type {
  BudgetDeferView,
  DeferRow,
  PayoutChangeItem,
} from "@/lib/budget-adjust-data";
import type { PricingState } from "./actions";
import {
  runBudgetDefer,
  requestDefer,
  requestSplit,
  withdrawPayoutChange,
} from "./adjust-actions";

const TIER_ORDER: DeferRow["tier"][] = ["OPEN_UNASSIGNED", "OPEN_ASSIGNED", "FINISHED"];

const TIER_LABEL: Record<DeferRow["tier"], string> = {
  OPEN_UNASSIGNED: "未完了・担当者なし",
  OPEN_ASSIGNED: "未完了・担当者あり",
  FINISHED: "完了分",
};

const STATUS_LABEL: Record<PayoutChangeItem["status"], { text: string; tone: string }> = {
  PENDING: { text: "返事待ち", tone: "bg-amber-100 text-amber-800" },
  AGREED: { text: "承諾済み", tone: "bg-green-100 text-green-700" },
  DECLINED: { text: "承諾なし", tone: "bg-gray-100 text-gray-600" },
  CANCELED: { text: "取り下げ・無効", tone: "bg-gray-100 text-gray-500" },
};

const btn =
  "rounded-lg border border-gray-300 bg-white px-3 py-1 text-xs font-medium hover:bg-gray-50 disabled:opacity-50";
const field = "rounded-lg border border-gray-300 px-2 py-1 text-xs";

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

/** 指定月から n か月後 */
const after = (year: number, month: number, n: number) => {
  const k = year * 12 + (month - 1) + n;
  return { year: Math.floor(k / 12), month: (k % 12) + 1 };
};

export function BudgetAdjust({
  year,
  month,
  view,
  requests,
}: {
  year: number;
  month: number;
  view: BudgetDeferView;
  requests: PayoutChangeItem[];
}) {
  const [runState, runAction, running] = useActionState(runBudgetDefer, {});
  const [busy, start] = useTransition();
  const [rowState, setRowState] = useState<PricingState>({});
  const act = (fn: () => Promise<PricingState>) =>
    start(async () => setRowState(await fn()));

  const { budget, fixed, room, payNow, deferTotal, shortage, rows, next } = view;
  const over = room === null ? 0 : Math.max(0, payNow - room);
  const nextLabel = `${next.year}年${next.month}月`;
  // 回す順(担当者なし → 担当者あり → 完了分)に並べる
  const byTier = (a: DeferRow, b: DeferRow) =>
    TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier);
  const picked = rows.filter((r) => r.defer).sort(byTier);
  const toApply = picked.filter((r) => r.assigneeId === null);
  const toAsk = picked.filter((r) => r.assigneeId !== null && !r.pending);
  const nextAfter = next.expected + deferTotal;

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
      <div>
        <h2 className="font-semibold">4. 予算に合わせた自動調整(先送り・分割)</h2>
        <p className="text-sm text-gray-500 mt-1">
          報酬の金額は変えずに、支払う月を後ろにずらして予算に収めます。担当者がいるタスクは、本人がアプリで承諾したときだけ変更します。承諾がなければ元のままです。
        </p>
      </div>

      {budget === null || room === null ? (
        <p className="text-sm text-gray-500">
          予算を設定すると、予算に収まるように先送りするタスクを自動で選びます。下の一覧から、タスクごとの先送り・分割はいつでもお願いできます。
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <Figure label="予算" value={yen(budget)} />
            <Figure
              label="動かせない支払い"
              value={yen(fixed)}
              hint="確定済みの給与・食事補助・経費精算・特別支給・分割の2回目以降"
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
                ? `下の ${picked.length}件(${yen(deferTotal)})を ${nextLabel} に先送りする案です。`
                : "先送りできるタスクがありません。"}
              {shortage > 0 &&
                ` すべて先送りしても ${yen(shortage)} 足りません。予算を見直すか、動かせない支払いを確認してください。`}
            </p>
          )}

          {picked.length > 0 && (
            <>
              <ul className="divide-y divide-gray-100">
                {picked.map((r) => (
                  <li key={r.taskId} className="py-3 space-y-1">
                    <RowHead row={r} right={
                      <span className="text-gray-500">
                        {year}年{month}月 → <b>{nextLabel}</b>
                      </span>
                    } />
                    <p className="text-xs">
                      {r.assigneeId === null ? (
                        <span className="text-brand">実行すると、そのまま先送りします</span>
                      ) : r.pending ? (
                        <span className="text-amber-700">返事待ち: {r.pending.text}</span>
                      ) : (
                        <span className="text-brand">実行すると、本人に承諾をお願いします</span>
                      )}
                    </p>
                    {r.deadline && <Deadline ymd={r.deadline} payDate={r.deferPayDate} />}
                  </li>
                ))}
              </ul>

              <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm">
                <p>
                  先送りしたあとの {nextLabel} の支払い見込み:{" "}
                  <b className="tabular-nums">{yen(nextAfter)}</b>
                  <span className="text-gray-500">
                    (いまの見込み {yen(next.expected)} + 先送りする分 {yen(deferTotal)})
                  </span>
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {next.budget === null
                    ? `${nextLabel} の予算はまだ設定されていません。先送りした分は翌月の支払いに積み上がるので、翌月の予算を決めるときに確認してください。`
                    : nextAfter > next.budget
                      ? `${nextLabel} の予算(${yen(next.budget)})を ${yen(nextAfter - next.budget)} 超えます。不足を先送りしているだけになっていないか確認してください。`
                      : `${nextLabel} の予算(${yen(next.budget)})に収まります。`}
                </p>
              </div>

              <form action={runAction} className="space-y-2">
                <input type="hidden" name="year" value={year} />
                <input type="hidden" name="month" value={month} />
                <button
                  type="submit"
                  disabled={toApply.length + toAsk.length === 0 || running}
                  className="rounded-lg bg-brand text-white px-5 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
                >
                  {running ? "実行中..." : "この内容で先送りする"}
                </button>
                <p className="text-xs text-gray-500">
                  担当者がいないタスク {toApply.length}件 はそのまま先送りし、担当者がいるタスク{" "}
                  {toAsk.length}件 は本人に承諾をお願いします(給与の画面とおてがみBOXに表示されます)。
                </p>
                <Notice state={runState} />
              </form>
            </>
          )}
        </>
      )}

      {rows.length > 0 && (
        <details className="text-sm border-t border-gray-100 pt-3">
          <summary className="cursor-pointer text-gray-700 font-medium">
            タスクごとに先送り・分割をお願いする({rows.length}件)
          </summary>
          <p className="text-xs text-gray-500 mt-2">
            分割は、完了した(完了申請中の)タスクの報酬を、合計は変えずに毎月同じ額ずつ払うものです。未完了のタスクは、先送りと一緒に期限も変えられます。
          </p>
          <ul className="mt-1 divide-y divide-gray-100">
            {[...rows].sort(byTier).map((r) => (
              <TaskControls
                key={r.taskId}
                row={r}
                year={year}
                month={month}
                busy={busy}
                act={act}
              />
            ))}
          </ul>
        </details>
      )}
      <Notice state={rowState} />

      {requests.length > 0 && (
        <details className="text-sm border-t border-gray-100 pt-3" open={requests.some((q) => q.status === "PENDING")}>
          <summary className="cursor-pointer text-gray-700 font-medium">
            お願いの状況(直近 {requests.length}件)
          </summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {requests.map((q) => (
              <li key={q.id} className="py-2 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-xs rounded-full px-2 py-0.5 ${STATUS_LABEL[q.status].tone}`}>
                    {STATUS_LABEL[q.status].text}
                  </span>
                  <span className="font-medium break-words">{q.title}</span>
                  <span className="text-xs text-gray-500">{q.userName}</span>
                </div>
                <p className="text-xs text-gray-600">
                  {q.text}
                  {q.newDueDate && ` / 期限を ${q.newDueDate} に変更`}
                </p>
                <p className="text-xs text-gray-400">
                  {q.createdAt} にお願い
                  {q.decidedAt && ` ・ ${q.decidedAt} に${STATUS_LABEL[q.status].text}`}
                </p>
                {q.status === "PENDING" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(() => withdrawPayoutChange(q.id))}
                    className={btn}
                  >
                    お願いを取り下げる
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-xs text-gray-500">
        支払う月を変えるときは、変更後の支払月を本人にはっきり伝える必要があります(このアプリでは、お願いの内容と承諾の日時が記録されます)。従業員がいる発注者や、役員が2人以上いる法人の場合は、フリーランス法により、仕事を受け取った日から60日以内に、決めた支払日までに払う義務があります。
      </p>
    </section>
  );
}

function RowHead({ row, right }: { row: DeferRow; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <span className="min-w-0">
        <span className="block font-medium break-words">{row.title}</span>
        <span className="block text-xs text-gray-500">
          {TIER_LABEL[row.tier]}
          {row.assigneeName && ` ・ ${row.assigneeName}`}
          {row.split && " ・ 分割払い(この月の分)"}
        </span>
      </span>
      <span className="tabular-nums text-sm shrink-0">
        {yen(row.pay)} {right}
      </span>
    </div>
  );
}

function Deadline({ ymd, payDate }: { ymd: string; payDate: string | null }) {
  return (
    <p className="text-xs text-amber-700">
      仕事は終わっています。受け取りから60日目は {jpDate(ymd)} です。
      {payDate &&
        (payDate > ymd
          ? ` 翌月に回すと支給日は ${jpDate(payDate)} で、60日を過ぎます。`
          : ` 翌月に回したときの支給日は ${jpDate(payDate)} で、60日以内です。`)}
    </p>
  );
}

function TaskControls({
  row,
  year,
  month,
  busy,
  act,
}: {
  row: DeferRow;
  year: number;
  month: number;
  busy: boolean;
  act: (fn: () => Promise<PricingState>) => void;
}) {
  const months = [1, 2, 3, 4, 5, 6].map((n) => after(year, month, n));
  const [to, setTo] = useState(`${months[0].year}-${months[0].month}`);
  const [due, setDue] = useState("");
  const [count, setCount] = useState(2);
  const finished = row.tier === "FINISHED";
  const each = Math.floor(row.pay / count);

  return (
    <li className="py-3 space-y-2">
      <RowHead row={row} />
      {row.pending && (
        <p className="text-xs text-amber-700">
          返事待ち: {row.pending.text}(新しくお願いすると、このお願いは取り下げられます)
        </p>
      )}
      {row.deadline && <Deadline ymd={row.deadline} payDate={row.deferPayDate} />}
      <div className="flex flex-wrap items-center gap-2">
        <select value={to} onChange={(e) => setTo(e.target.value)} className={field} aria-label="先送りする月">
          {months.map((m) => (
            <option key={`${m.year}-${m.month}`} value={`${m.year}-${m.month}`}>
              {m.year}年{m.month}月
            </option>
          ))}
        </select>
        {!finished && (
          <label className="text-xs text-gray-500 flex items-center gap-1">
            新しい期限(任意)
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={field} />
          </label>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const [y, m] = to.split("-").map(Number);
            act(() => requestDefer(row.taskId, y, m, finished || !due ? null : due));
          }}
          className={btn}
        >
          {row.assigneeId === null ? "この月に先送りする" : "先送りをお願いする"}
        </button>
      </div>
      {finished && row.assigneeId !== null && !row.split && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className={field}
            aria-label="分ける回数"
          >
            {[2, 3, 4, 6, 12].map((n) => (
              <option key={n} value={n}>
                {n}回に分ける
              </option>
            ))}
          </select>
          <span className="text-xs text-gray-500">
            {year}年{month}月から毎月 約{yen(each)}
          </span>
          <button
            type="button"
            disabled={busy || row.pay < count}
            onClick={() => act(() => requestSplit(row.taskId, count))}
            className={btn}
          >
            分割をお願いする
          </button>
        </div>
      )}
    </li>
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
