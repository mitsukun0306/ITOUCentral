import Link from "next/link";
import { MonthNav } from "@/components/MonthNav";
import { PAYROLL_METHOD_LABEL, netPay } from "@/lib/payroll";
import { yen } from "@/lib/format";
import type { PayrollMethod } from "@/lib/generated/prisma";

type TaskRow = {
  id: string;
  title: string;
  rewardLabel: string; // 報酬方式
  detail: string; // 内訳(例: 手付金 ¥10,000 + ¥3,000 × 5)
  base: number; // 減額前
  payable: number; // 減額後(実支給)
  penaltyLabel: string | null;
  split: { index: number; count: number; whole: number } | null; // 分割払いのとき
};

type ExpenseRow = {
  id: string;
  title: string;
  category: string | null;
  date: string;
  amount: number;
};

type MealInfo = {
  days: number;
  total: number;
  ratePermille: number;
  limit: number;
  eligible: boolean;
};

type DeductionRow = {
  id: string;
  label: string;
  amount: number;
  note: string | null;
};

export function MemberPayroll({
  year,
  month,
  method,
  task,
  meal,
  expense,
  bonus,
  total,
  status,
  mealInfo,
  expenses,
  note,
  deductionTotal,
  deductions,
  tasks,
}: {
  year: number;
  month: number;
  method: PayrollMethod;
  task: number | null; // タスク報酬(内訳不明の確定月は null)
  meal: number | null; // 食事補助(内訳不明の確定月は null)
  expense: number; // 経費精算
  bonus: number; // 特別支給(ルーレット当選額)
  total: number; // 支給額(天引き前)
  status: string | null;
  mealInfo: MealInfo;
  expenses: ExpenseRow[];
  note: string | null;
  deductionTotal: number;
  deductions: DeductionRow[];
  tasks: TaskRow[];
}) {
  const net = netPay(total, deductionTotal);
  const confirmed = status === "CONFIRMED";
  const welfare = (meal ?? 0) + expense;
  const manual = method === "MONTHLY_MANUAL";
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-2xl font-bold">給与</h1>
        <Link
          href="/payroll/statement"
          className="text-sm px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50"
        >
          年間報酬明細(確定申告用)
        </Link>
        </div>
        <MonthNav year={year} month={month} basePath="/payroll" />
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-6">
        <p className="text-sm text-gray-500">
          {year}年{month}月の報酬
          {status === "CONFIRMED" ? (
            <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700">
              確定
            </span>
          ) : (
            <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
              見込み(未確定)
            </span>
          )}
        </p>
        <p className="text-4xl font-bold text-brand mt-2">{yen(net)}</p>
        <p className="text-xs text-gray-400 mt-1">差引支給額</p>

        <div className={`grid grid-cols-2 gap-3 mt-4 ${bonus > 0 ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
          <Summary
            label={
              task == null
                ? "報酬(タスク+食事補助)"
                : manual
                  ? "報酬(手入力)"
                  : "タスク報酬"
            }
            value={yen(task ?? total - expense - bonus)}
          />
          <Summary
            label={meal == null ? "厚生費(経費精算)" : "厚生費(食事補助・経費)"}
            value={yen(welfare)}
            accent="text-emerald-700"
          />
          {bonus > 0 && (
            <Summary label="特別支給" value={yen(bonus)} accent="text-amber-700" />
          )}
          <Summary label="天引き" value={deductionTotal > 0 ? `−${yen(deductionTotal)}` : "¥0"} accent={deductionTotal > 0 ? "text-red-600" : undefined} />
          <Summary label="差引支給額" value={yen(net)} strong />
        </div>
        {task == null && (
          <p className="text-xs text-amber-700 mt-2">
            この月は内訳を記録する前に確定したため、タスク報酬と食事補助を分けずに合計で表示しています。
          </p>
        )}
        <p className="text-xs text-gray-400 mt-2">
          計算方式: {PAYROLL_METHOD_LABEL[method]}
        </p>
        {note && <p className="text-sm text-gray-600 mt-2">備考: {note}</p>}
      </div>

      {method !== "MONTHLY_MANUAL" && (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <h2 className="font-semibold">タスク報酬</h2>
            <p className="text-xs text-gray-400 mt-0.5">この月に計上される完了タスク</p>
          </div>
          {tasks.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-gray-400">
              この月に完了したタスクはありません
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-400 border-b border-gray-100">
                  <th className="px-4 py-2 font-medium">タスク</th>
                  <th className="px-4 py-2 font-medium text-right">報酬</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr key={t.id} className="border-b border-gray-50">
                    <td className="px-4 py-2">
                      {t.title}
                      <span className="block text-[11px] text-gray-400 mt-0.5">
                        {t.rewardLabel}: {t.detail}
                      </span>
                      {t.split && (
                        <span className="block text-[11px] text-amber-700 mt-0.5">
                          分割払い {t.split.index}/{t.split.count}回目(全体 {yen(t.split.whole)} のうち今月分)
                        </span>
                      )}
                      {t.penaltyLabel && (
                        <span className="block text-[11px] text-red-600 mt-0.5">
                          遅延減額: {t.penaltyLabel}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right font-medium whitespace-nowrap">
                      {t.split ? (
                        yen(t.payable)
                      ) : t.penaltyLabel ? (
                        <>
                          <span className="text-gray-400 line-through mr-2 font-normal">
                            {yen(t.base)}
                          </span>
                          <span className="text-red-600">{yen(t.payable)}</span>
                        </>
                      ) : (
                        yen(t.payable)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100">
          <h2 className="font-semibold">厚生費</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            食事補助・経費精算など、タスク報酬とは別に支給されるもの
          </p>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-400 border-b border-gray-100">
              <th className="px-4 py-2 font-medium">項目</th>
              <th className="px-4 py-2 font-medium text-right">金額</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-gray-50">
              <td className="px-4 py-2">
                食事補助
                <span className="block text-[11px] text-gray-400 mt-0.5">
                  {manual
                    ? "手入力方式のため、食事補助は報酬(手入力)に含めて支給されます"
                    : meal == null
                      ? "内訳を記録する前に確定した月のため、報酬額に含めて表示しています"
                      : confirmed
                        ? "確定時の金額"
                        : mealInfo.eligible
                          ? `承認済み ${mealInfo.days}日・${yen(mealInfo.total)} × ${mealInfo.ratePermille / 10}%(上限 ${yen(mealInfo.limit)})`
                          : `承認済み ${mealInfo.days}日(月10日以上で支給対象)`}
                </span>
              </td>
              <td className="px-4 py-2 text-right font-medium whitespace-nowrap">
                {meal == null || manual ? "-" : yen(meal)}
              </td>
            </tr>
            {expenses.length === 0 ? (
              <tr className="border-b border-gray-50">
                <td className="px-4 py-2">
                  経費精算
                  <span className="block text-[11px] text-gray-400 mt-0.5">
                    {task == null
                      ? "この月は経費精算を給与に含める前に確定しています"
                      : "この月に承認された経費はありません"}
                  </span>
                </td>
                <td className="px-4 py-2 text-right font-medium">{yen(expense)}</td>
              </tr>
            ) : (
              expenses.map((x) => (
                <tr key={x.id} className="border-b border-gray-50">
                  <td className="px-4 py-2">
                    経費精算: {x.title}
                    <span className="block text-[11px] text-gray-400 mt-0.5">
                      {x.date}
                      {x.category && ` ・ ${x.category}`}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right font-medium whitespace-nowrap">
                    {yen(x.amount)}
                  </td>
                </tr>
              ))
            )}
            {confirmed && task != null && expenses.reduce((s, x) => s + x.amount, 0) !== expense && (
              <tr className="border-b border-gray-50">
                <td colSpan={2} className="px-4 py-2 text-[11px] text-amber-700">
                  確定時の経費精算額は {yen(expense)} です(確定後に経費の承認状況が変わっています)。
                </td>
              </tr>
            )}
            <tr className="bg-gray-50 font-semibold">
              <td className="px-4 py-2">合計</td>
              <td className="px-4 py-2 text-right text-emerald-700">
                {yen(manual ? expense : welfare)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {bonus > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">特別支給</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              クリスマス特別ルーレットの当選額(ランクの報酬実績には含まれません)
            </p>
          </div>
          <p className="font-semibold text-amber-700 whitespace-nowrap">{yen(bonus)}</p>
        </div>
      )}

      {deductions.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100">
            <h2 className="font-semibold">天引き</h2>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-400 border-b border-gray-100">
                <th className="px-4 py-2 font-medium">項目</th>
                <th className="px-4 py-2 font-medium text-right">天引き額</th>
              </tr>
            </thead>
            <tbody>
              {deductions.map((d) => (
                <tr key={d.id} className="border-b border-gray-50">
                  <td className="px-4 py-2">
                    {d.label}
                    {d.note && (
                      <span className="block text-[11px] text-gray-400 mt-0.5">
                        {d.note}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right font-medium text-red-600 whitespace-nowrap">
                    −{yen(d.amount)}
                  </td>
                </tr>
              ))}
              <tr className="bg-gray-50 font-semibold">
                <td className="px-4 py-2">合計</td>
                <td className="px-4 py-2 text-right text-red-600">
                  −{yen(deductionTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Summary({
  label,
  value,
  accent,
  strong,
}: {
  label: string;
  value: string;
  accent?: string;
  strong?: boolean;
}) {
  return (
    <div className="rounded-lg border border-gray-200 px-3 py-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className={`mt-1 font-bold ${strong ? "text-lg text-brand" : "text-base"} ${accent ?? ""}`}>
        {value}
      </p>
    </div>
  );
}
