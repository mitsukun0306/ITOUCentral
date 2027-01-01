"use client";

import { useActionState, useState } from "react";
import { updateSetting, type SettingState } from "./actions";
import { PAYROLL_METHOD_LABEL, PAYROLL_METHODS } from "@/lib/payroll";
import type { PayrollMethod } from "@/lib/generated/prisma";
import { BENEFIT_ITEMS, type BenefitToggles } from "@/lib/benefits";
import {
  PAY_LIMIT_DAYS,
  jpDay,
  jstYmd,
  maxDaysToPay,
  payMonthInfo,
  payrollMonthOf,
  scheduleError,
  scheduleLabel,
} from "@/lib/pay-schedule";


const METHOD_DESC: Record<PayrollMethod, string> = {
  TASK_FIXED:
    "完了タスクごとに、タスクで選んだ報酬方式(固定報酬 / 手付金 + 単価 × 成果量)で計算し、その合計を給与にします。",
  UNIT_QUANTITY:
    "完了タスクごとに、タスクで選んだ報酬方式で計算し、その合計を給与にします。",
  MONTHLY_MANUAL: "自動計算せず、管理者が月ごとに金額を手入力して確定します。",
};

const initial: SettingState = {};

export function SettingsForm({
  companyName,
  defaultPayrollMethod,
  benefits,
  paySchedule,
  advanceFeeEnabled,
}: {
  advanceFeeEnabled: boolean;
  companyName: string;
  defaultPayrollMethod: PayrollMethod;
  benefits: BenefitToggles;
  paySchedule: { closingDay: number; payDay: number; payNextMonth: boolean; from: string };
}) {
  const [state, action, pending] = useActionState(updateSetting, initial);
  // 送信後も選んだ値を残すため、制御コンポーネントにする
  const [closingDay, setClosingDay] = useState(paySchedule.closingDay);
  const [payDay, setPayDay] = useState(paySchedule.payDay);
  const [payNextMonth, setPayNextMonth] = useState(paySchedule.payNextMonth);

  return (
    <form
      action={action}
      className="bg-white rounded-xl border border-gray-200 p-6 space-y-5"
    >
      <label className="block">
        <span className="block text-sm font-medium mb-1">組織名</span>
        <input
          name="companyName"
          defaultValue={companyName}
          className={inputCls}
        />
      </label>

      <div>
        <span className="block text-sm font-medium mb-2">
          既定の給与計算方式
        </span>
        <div className="space-y-2">
          {PAYROLL_METHODS.map((m) => (
            <label
              key={m}
              className="flex items-start gap-3 rounded-lg border border-gray-200 p-3 cursor-pointer hover:bg-gray-50"
            >
              <input
                type="radio"
                name="defaultPayrollMethod"
                value={m}
                defaultChecked={
                  m ===
                  (defaultPayrollMethod === "UNIT_QUANTITY"
                    ? "TASK_FIXED"
                    : defaultPayrollMethod)
                }
                className="mt-1"
              />
              <span>
                <span className="block text-sm font-medium">
                  {PAYROLL_METHOD_LABEL[m]}
                </span>
                <span className="block text-xs text-gray-500 mt-0.5">
                  {METHOD_DESC[m]}
                </span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <PayScheduleFields
        closingDay={closingDay}
        payDay={payDay}
        payNextMonth={payNextMonth}
        from={paySchedule.from}
        onClosingDay={setClosingDay}
        onPayDay={setPayDay}
        onPayNextMonth={setPayNextMonth}
      />

      <div>
        <span className="block text-sm font-medium mb-1">報酬の前払いの手数料</span>
        <span className="block text-xs text-gray-500 mb-2">
          メンバーは、終わった仕事の報酬を支給日より前に受け取る申請ができます(給与画面)。受け取った額は、本人が承諾した場合だけ給与から天引きします。
        </span>
        <label className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3 cursor-pointer hover:bg-gray-50">
          <span>
            <span className="block text-sm font-medium">手数料を取る(法律の上限まで)</span>
            <span className="block text-xs text-gray-500 mt-0.5">
              支給日まで5日以内は無料。それより前は、利息制限法の上限の年率(未精算の合計が10万円未満は年20%、100万円未満は年18%、それ以上は年15%)を、受け取る額に対して支給日までの日数で日割りした額です(例: 1万円を30日前に前払いすると手数料161円、受け取る額9,839円)。これより高い率や、別名目の費用は設定できません。
            </span>
            <span className="block text-xs text-amber-700 mt-1">
              手数料を取って前払いを繰り返すと、上限の範囲内でも貸金業の登録が必要と判断されるおそれがあります。オンにする前に、弁護士などの専門家に確認してください。オフのあいだは手数料 0円 で前払いだけ使えます。
            </span>
          </span>
          <span className="relative inline-flex shrink-0 items-center">
            <input
              type="checkbox"
              name="advanceFeeEnabled"
              defaultChecked={advanceFeeEnabled}
              className="peer sr-only"
            />
            <span className="h-6 w-11 rounded-full bg-gray-300 transition-colors peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40" />
            <span className="absolute left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
          </span>
        </label>
      </div>

      <div>
        <span className="block text-sm font-medium mb-1">福利厚生の提供</span>
        <span className="block text-xs text-gray-500 mb-2">
          オフにした項目は、福利厚生ページでメンバーに「ごめんなさい」メッセージが表示され、新規の申請ができなくなります。
        </span>
        <div className="space-y-2">
          {BENEFIT_ITEMS.map((b) => {
            const name = `benefit${b.key[0].toUpperCase()}${b.key.slice(1)}Enabled`;
            return (
              <label
                key={b.key}
                className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3 cursor-pointer hover:bg-gray-50"
              >
                <span>
                  <span className="block text-sm font-medium">{b.label}</span>
                  <span className="block text-xs text-gray-500 mt-0.5">
                    {b.description}
                  </span>
                </span>
                <span className="relative inline-flex shrink-0 items-center">
                  <input
                    type="checkbox"
                    name={name}
                    defaultChecked={benefits[b.key]}
                    className="peer sr-only"
                  />
                  <span className="h-6 w-11 rounded-full bg-gray-300 transition-colors peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40" />
                  <span className="absolute left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {state.error && (
        <p className="text-sm text-red-600 bg-red-50 rounded-md px-3 py-2">
          {state.error}
        </p>
      )}
      {state.ok && (
        <p className="text-sm text-green-700 bg-green-50 rounded-md px-3 py-2">
          保存しました
        </p>
      )}

      <div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-brand text-white px-5 py-2 text-sm font-medium hover:bg-brand-dark disabled:opacity-60"
        >
          {pending ? "保存中..." : "保存"}
        </button>
      </div>
    </form>
  );
}

const inputCls =
  "w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand";

const DAYS = [...Array.from({ length: 28 }, (_, i) => i + 1), 0];
const dayText = (d: number) => (d === 0 ? "月末" : `${d}日`);
const selectCls =
  "rounded-lg border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand";

/** 給与の締め日と支給日。選んだ内容で、これからの支給日の例をその場で見せる */
function PayScheduleFields({
  closingDay,
  payDay,
  payNextMonth,
  from,
  onClosingDay,
  onPayDay,
  onPayNextMonth,
}: {
  closingDay: number;
  payDay: number;
  payNextMonth: boolean;
  from: string;
  onClosingDay: (n: number) => void;
  onPayDay: (n: number) => void;
  onPayNextMonth: (b: boolean) => void;
}) {
  const rule = { closingDay, payDay, payNextMonth };
  const error = scheduleError(rule);
  const schedule = { ...rule, from: new Date(from) };
  const maxDays = error ? null : maxDaysToPay(rule);
  // これからの3回分の例(今日が入る締めの期間から)
  const first = payrollMonthOf(schedule, new Date());
  const examples = error
    ? []
    : [0, 1, 2].map((i) => {
        const k = first.year * 12 + (first.month - 1) + i;
        const pay = { year: Math.floor(k / 12), month: (k % 12) + 1 };
        return { pay, info: payMonthInfo(schedule, pay) };
      });

  return (
    <div>
      <span className="block text-sm font-medium mb-1">給与の締め日と支給日</span>
      <span className="block text-xs text-gray-500 mb-2">
        締め日までに終わった仕事(完了申請した日で数えます)を、次の支給日に払います。支給日が土日・祝日・年末年始(12月31日〜1月3日)に当たる月は、前の営業日に払います。
      </span>
      <div className="rounded-lg border border-gray-200 p-3 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="block text-xs text-gray-500 mb-1">締め日</span>
            <select
              name="payrollClosingDay"
              value={closingDay}
              onChange={(e) => onClosingDay(Number(e.target.value))}
              className={selectCls}
            >
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {dayText(d)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs text-gray-500 mb-1">支給する月</span>
            <select
              name="payrollPayNextMonth"
              value={payNextMonth ? "next" : "same"}
              onChange={(e) => onPayNextMonth(e.target.value === "next")}
              className={selectCls}
            >
              <option value="next">締めた月の翌月</option>
              <option value="same">締めた月のうち(当月)</option>
            </select>
          </label>
          <label className="block">
            <span className="block text-xs text-gray-500 mb-1">支給日</span>
            <select
              name="payrollPayDay"
              value={payDay}
              onChange={(e) => onPayDay(Number(e.target.value))}
              className={selectCls}
            >
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {dayText(d)}
                </option>
              ))}
            </select>
          </label>
          {!error && <span className="text-sm font-semibold pb-2">{scheduleLabel(rule)}</span>}
        </div>

        {error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : (
          <>
            <ul className="text-xs text-gray-600 space-y-0.5">
              {examples.map(({ pay, info }) => (
                <li key={`${pay.year}-${pay.month}`}>
                  {info.period
                    ? `${jpDay(info.period.start)}〜${jpDay(info.period.end)}に終わった仕事`
                    : "(この月は対象の期間なし)"}
                  {" → "}
                  <span className="font-medium text-gray-900">
                    {jpDay(info.payDate, true)}に支給
                  </span>
                  ({pay.year}年{pay.month}月分)
                  {info.movedFrom && ` ※${jpDay(info.movedFrom)}が休みのため前倒し`}
                </li>
              ))}
            </ul>
            <p
              className={`text-xs ${maxDays! > PAY_LIMIT_DAYS ? "text-amber-700" : "text-gray-500"}`}
            >
              仕事を受け取ってから支給まで、最長 {maxDays} 日です。
              {maxDays! > PAY_LIMIT_DAYS + 2
                ? "フリーランス法の期限(受け取りから60日以内。月ごとの締めでは2か月以内)を超えます。従業員がいる発注者や、役員が2人以上いる法人は、この設定では法律違反になるおそれがあります。"
                : maxDays! > PAY_LIMIT_DAYS
                  ? "60日を少し超えますが、月ごとに締める場合は「2か月以内」として扱われ、フリーランス法上は問題とされません(公正取引委員会 Q&A)。"
                  : "フリーランス法の期限(受け取りから60日以内)に収まります。"}
            </p>
          </>
        )}
        <p className="text-xs text-gray-500">
          このルールは {jpDay(jstYmd(new Date(from)), true)} 以後の仕事・食事・経費に使います。それより前の分は、これまでどおり「その月の分」として数えます。あとから締め日を変えると、まだ確定していない月の給与の中身が入れ替わります。変える前に、確定していない月がないか確認してください。
        </p>
      </div>
    </div>
  );
}
