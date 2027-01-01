"use client";

import { useActionState, useState, useTransition } from "react";
import type { AdvanceItem, AdvanceOffer } from "@/lib/advance-data";
import {
  ADVANCE_FREE_DAYS,
  ADVANCE_MIN,
  advanceAmountError,
  advanceFee,
  todayJst,
} from "@/lib/advance";
import { yen } from "@/lib/format";
import {
  cancelAdvance,
  requestAdvance,
  type AdvanceState,
} from "@/app/(app)/payroll/advance-actions";

export const ADVANCE_STATUS_LABEL: Record<AdvanceItem["status"], string> = {
  REQUESTED: "振り込み待ち",
  PAID: "振り込み済み(給与から天引き)",
  REJECTED: "断られました(天引きなし)",
  CANCELED: "取り下げ・取り消し(天引きなし)",
};

const inputCls =
  "rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand";

/**
 * 報酬の前払い(メンバー本人)。すでに終わった仕事の報酬の範囲で、支給日より前に受け取る申請をする。
 * 手数料・受け取る額・天引きされる額をその場で見せ、承諾のチェックを入れたときだけ申請できる。
 */
export function AdvancePanel({
  offers,
  outstanding,
  feeEnabled,
  items,
}: {
  offers: AdvanceOffer[];
  /** 未精算の前払いの合計(手数料の率を決めるのに使う) */
  outstanding: number;
  feeEnabled: boolean;
  items: AdvanceItem[];
}) {
  const open = offers.filter((o) => o.available >= ADVANCE_MIN);
  const [state, action, pending] = useActionState(requestAdvance, {} as AdvanceState);
  const [target, setTarget] = useState(open[0] ? `${open[0].year}-${open[0].month}` : "");
  const [amountText, setAmountText] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, start] = useTransition();
  const [cancelState, setCancelState] = useState<AdvanceState>({});

  const offer = open.find((o) => `${o.year}-${o.month}` === target) ?? open[0];
  const amount = Number(amountText);
  const amountError =
    offer && amountText !== "" ? advanceAmountError(amount, offer.available) : null;
  const fee =
    offer && amountText !== "" && !amountError
      ? advanceFee({
          amount,
          outstanding,
          today: todayJst(),
          payDate: offer.payDate,
          enabled: feeEnabled,
        })
      : null;

  const waiting = items.filter((i) => i.status === "REQUESTED");
  const history = items.filter((i) => i.status !== "REQUESTED");
  if (open.length === 0 && items.length === 0) return null;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
      <div>
        <h2 className="font-semibold">報酬の前払い</h2>
        <p className="text-sm text-gray-600 mt-1">
          すでに終わった仕事の報酬を、支給日より前に受け取れます。受け取った額は、その月の給与から天引きして精算します。申請するかどうかは自由で、下の内容を承諾したときだけ天引きします。
        </p>
        <p className="text-xs text-gray-500 mt-1">
          {feeEnabled
            ? `手数料: 支給日まで${ADVANCE_FREE_DAYS}日以内は無料。それより前は、法律(利息制限法)の上限の年率(合計10万円未満は年20%、100万円未満は年18%、それ以上は年15%)を、受け取る額に対して支給日までの日数で日割りした額です。ほかの名目の費用はありません。`
            : "手数料はかかりません。"}
        </p>
      </div>

      {open.length > 0 && offer ? (
        <form action={action} className="rounded-lg border border-gray-200 p-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="block text-xs text-gray-500 mb-1">どの月の給与から</span>
              <select
                name="target"
                value={`${offer.year}-${offer.month}`}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setAgree(false);
                }}
                className={inputCls}
              >
                {open.map((o) => (
                  <option key={`${o.year}-${o.month}`} value={`${o.year}-${o.month}`}>
                    {o.year}年{o.month}月分({o.payDateLabel}支給)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs text-gray-500 mb-1">前払い額(円)</span>
              <input
                name="amount"
                type="number"
                inputMode="numeric"
                min={ADVANCE_MIN}
                max={offer.available}
                step={1}
                value={amountText}
                onChange={(e) => {
                  setAmountText(e.target.value);
                  setAgree(false);
                }}
                className={`${inputCls} w-40`}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setAmountText(String(offer.available));
                setAgree(false);
              }}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm hover:bg-gray-50"
            >
              上限まで
            </button>
          </div>
          <p className="text-xs text-gray-500">
            前払いできるのは {yen(offer.available)} まで(終わった仕事の報酬 {yen(offer.earned)}
            {offer.deductions > 0 && ` − 天引き ${yen(offer.deductions)}`}
            {offer.requested > 0 && ` − 申請中 ${yen(offer.requested)}`})。支給日まであと{offer.days}日です。
          </p>
          {amountError && <p className="text-sm text-red-600">{amountError}</p>}

          {fee && (
            <>
              <input type="hidden" name="shownFee" value={fee.fee} />
              <dl className="rounded-lg bg-gray-50 px-4 py-3 text-sm space-y-1">
                <div className="flex justify-between gap-3">
                  <dt>前払い額</dt>
                  <dd>{yen(amount)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>
                    手数料
                    <span className="text-xs text-gray-500">
                      {fee.freeReason === "within-free-days"
                        ? `(支給日まで${ADVANCE_FREE_DAYS}日以内のため無料)`
                        : fee.freeReason === "off"
                          ? "(なし)"
                          : `(年${fee.ratePercent}% × ${fee.days}日。これより上がりません)`}
                    </span>
                  </dt>
                  <dd>− {yen(fee.fee)}</dd>
                </div>
                <div className="flex justify-between gap-3 font-semibold border-t border-gray-200 pt-1">
                  <dt>受け取る額</dt>
                  <dd>{yen(fee.receive)}</dd>
                </div>
                <div className="flex justify-between gap-3 text-red-700">
                  <dt>
                    {offer.year}年{offer.month}月分の給与からの天引き
                  </dt>
                  <dd>− {yen(amount)}</dd>
                </div>
              </dl>
              <label className="flex items-start gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  name="agree"
                  checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                  className="mt-1"
                />
                <span>
                  上の内容を確認しました。{yen(fee.receive)} を前払いで受け取り、{offer.year}年
                  {offer.month}月分の給与から {yen(amount)} を天引きすることを承諾します。
                </span>
              </label>
            </>
          )}

          {state.error && (
            <p className="text-sm text-red-600 bg-red-50 rounded-md px-3 py-2">{state.error}</p>
          )}
          {state.ok && (
            <p className="text-sm text-green-700 bg-green-50 rounded-md px-3 py-2">{state.ok}</p>
          )}
          <button
            type="submit"
            disabled={pending || !fee || !agree}
            className="rounded-lg bg-brand text-white px-5 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-50"
          >
            {pending ? "申請中..." : "承諾して前払いを申請する"}
          </button>
        </form>
      ) : (
        <p className="text-sm text-gray-500">
          いま前払いできる報酬はありません(完了が承認された仕事の報酬が対象です)。
        </p>
      )}

      {(cancelState.error || cancelState.ok) && (
        <p
          className={`text-sm rounded-md px-3 py-2 ${cancelState.error ? "text-red-600 bg-red-50" : "text-green-700 bg-green-50"}`}
        >
          {cancelState.error ?? cancelState.ok}
        </p>
      )}
      {waiting.length > 0 && (
        <ul className="space-y-2">
          {waiting.map((i) => (
            <li key={i.id} className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
              <p className="font-medium">
                {i.year}年{i.month}月分から {yen(i.amount)} の前払い({ADVANCE_STATUS_LABEL[i.status]})
              </p>
              <p className="text-xs text-gray-600">
                {i.requestedAt} に承諾して申請 / 手数料は最大 {yen(i.fee)} / 振り込まれるまで天引きはありません
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => start(async () => setCancelState(await cancelAdvance(i.id)))}
                className="mt-2 rounded-lg border border-gray-300 bg-white px-3 py-1 text-xs hover:bg-gray-50 disabled:opacity-50"
              >
                申請を取り下げる
              </button>
            </li>
          ))}
        </ul>
      )}
      {history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-gray-700">前払いの記録({history.length}件)</summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {history.map((i) => (
              <li key={i.id} className="py-2">
                <p className="font-medium">
                  {i.year}年{i.month}月分 {yen(i.amount)} / {ADVANCE_STATUS_LABEL[i.status]}
                </p>
                <p className="text-xs text-gray-600">
                  {i.requestedAt} に承諾
                  {i.status === "PAID" &&
                    ` / ${i.decidedAt} に振り込み記録(受取 ${yen(i.amount - (i.paidFee ?? 0))}・手数料 ${yen(i.paidFee ?? 0)})`}
                </p>
                <p className="text-xs text-gray-400 whitespace-pre-line">{i.consentText}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
