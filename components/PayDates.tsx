import { jpDay, type PayMonthInfo } from "@/lib/pay-schedule";

/** その支給月の締め日と支給日(給与画面・ダッシュボードで共通) */
export function PayDates({
  year,
  month,
  info,
}: {
  year: number;
  month: number;
  info: PayMonthInfo;
}) {
  if (!info.applies) {
    return (
      <p className="text-xs text-gray-500">
        {year}年{month}月分は、締め日と支給日のルール({info.label})を決める前の月です。支給日は表示しません。
      </p>
    );
  }
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm space-y-1">
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <span>
          <span className="text-xs text-gray-500 mr-2">支給日</span>
          <span className="font-semibold">{jpDay(info.payDate, true)}</span>
        </span>
        <span>
          <span className="text-xs text-gray-500 mr-2">締め日</span>
          <span className="font-semibold">
            {info.period ? jpDay(info.period.end, true) : "対象の期間なし"}
          </span>
        </span>
        <span className="text-xs text-gray-500 self-center">{info.label}</span>
      </div>
      <p className="text-xs text-gray-500">
        {info.period
          ? `${year}年${month}月分の給与には、${jpDay(info.period.start)}〜${jpDay(info.period.end)}に終わった仕事(完了申請した日で数えます)、その間の食事補助、その間に承認された経費精算が入ります。支給月を指定したタスクは、指定した月に入ります。`
          : `${year}年${month}月分は、ルールを切り替えた最初の月です。自動で入るのは、支給月を${year}年${month}月に指定したタスクと特別支給だけです。`}
        {info.movedFrom &&
          ` ${jpDay(info.movedFrom)}は銀行の休みのため、前の営業日に支給します。`}
      </p>
    </div>
  );
}
