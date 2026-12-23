"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { yen } from "@/lib/format";
import type { AnnualStatement } from "@/lib/payroll";

const STATUS_LABEL: Record<string, string> = {
  CONFIRMED: "確定",
  DRAFT: "下書き",
};

function statusLabel(status: string | null, gross: number): string {
  if (status) return STATUS_LABEL[status] ?? status;
  return gross === 0 ? "―" : "見込み";
}

/** CSV の1セルをエスケープ */
function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function AnnualStatementView({
  statement,
  memberName,
  memberId,
  companyName,
  issuedOn,
  isAdmin,
  members,
  years,
}: {
  statement: AnnualStatement;
  memberName: string;
  memberId: string;
  companyName: string;
  issuedOn: string;
  isAdmin: boolean;
  members: { id: string; name: string; active: boolean }[];
  years: number[];
}) {
  const router = useRouter();
  const { year, months, total, confirmedGross, unconfirmedMonths, breakdownUnknownMonths } =
    statement;
  const opt = (v: number | null) => (v == null ? "―" : yen(v));

  const go = (y: number, uid: string) => {
    const q = new URLSearchParams({ year: String(y) });
    if (isAdmin && uid) q.set("user", uid);
    router.push(`/payroll/statement?${q.toString()}`);
  };

  const downloadCsv = () => {
    const header = [
      "年",
      "月",
      "状態",
      "タスク報酬",
      "食事補助",
      "報酬額(天引き前)",
      "経費精算",
      "特別支給",
      "源泉徴収税額",
      "その他天引き",
      "差引支給額",
    ];
    const rows: (string | number)[][] = months.map((m) => [
      year,
      m.month,
      statusLabel(m.status, m.gross + m.expense + m.bonus),
      m.task ?? "",
      m.meal ?? "",
      m.gross,
      m.expense,
      m.bonus,
      m.withholding,
      m.otherDeduction,
      m.net,
    ]);
    rows.push([
      year,
      "合計",
      "",
      total.task,
      total.meal,
      total.gross,
      total.expense,
      total.bonus,
      total.withholding,
      total.otherDeduction,
      total.net,
    ]);
    const lines = [
      [`${companyName} 年間報酬明細`],
      [`対象者`, memberName],
      [`対象期間`, `${year}年1月〜12月`],
      [`発行日`, issuedOn],
      [],
      header,
      ...rows,
    ].map((r) => r.map(csvCell).join(","));
    // Excel で文字化けしないよう BOM 付き UTF-8
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `報酬明細_${year}_${memberName}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const maxGross = Math.max(1, ...months.map((m) => m.gross));

  return (
    <div className="space-y-5">
      {/* 操作バー(印刷時は非表示) */}
      <div className="flex items-center justify-between flex-wrap gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <Link href="/payroll" className="text-sm text-gray-500 hover:underline">
            ‹ 給与
          </Link>
          <h1 className="text-2xl font-bold">年間報酬明細</h1>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && (
            <select
              value={memberId}
              onChange={(e) => go(year, e.target.value)}
              className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm bg-white"
              aria-label="メンバー"
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.active ? "" : "(無効)"}
                </option>
              ))}
            </select>
          )}
          <select
            value={year}
            onChange={(e) => go(Number(e.target.value), memberId)}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm bg-white"
            aria-label="対象年"
          >
            {(years.includes(year) ? years : [year, ...years]).map((y) => (
              <option key={y} value={y}>
                {y}年分
              </option>
            ))}
          </select>
          <button
            onClick={downloadCsv}
            className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-sm hover:bg-gray-50"
          >
            CSV ダウンロード
          </button>
          <button
            onClick={() => window.print()}
            className="px-3 py-1.5 rounded-lg bg-brand text-white text-sm hover:opacity-90"
          >
            印刷 / PDF 保存
          </button>
        </div>
      </div>

      {unconfirmedMonths.length > 0 && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          {unconfirmedMonths.map((m) => `${m}月`).join("・")}
          は給与が未確定のため、見込み額で表示しています。確定申告には全月の確定後の明細を使ってください。
        </p>
      )}

      {/* 明細本体(印刷対象) */}
      <div className="bg-white rounded-xl border border-gray-200 p-6 print:border-0 print:p-0">
        <div className="flex items-start justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-xl font-bold">{year}年分 報酬明細</h2>
            <p className="text-sm text-gray-500 mt-1">
              対象期間: {year}年1月1日〜{year}年12月31日(給与月ベース)
            </p>
          </div>
          <div className="text-sm text-right">
            <p>
              支払者: <span className="font-medium">{companyName}</span>
            </p>
            <p>
              受取人: <span className="font-medium">{memberName}</span> 様
            </p>
            <p className="text-gray-400 text-xs mt-1">発行日: {issuedOn}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mt-5">
          <Stat label="報酬額 合計(天引き前)" value={yen(total.gross)} strong />
          <Stat label="うちタスク報酬" value={yen(total.task)} />
          <Stat label="うち食事補助(厚生費)" value={yen(total.meal)} />
          <Stat label="経費精算 合計(厚生費・報酬額外)" value={yen(total.expense)} />
          {total.bonus > 0 && (
            <Stat label="特別支給 合計(報酬額外)" value={yen(total.bonus)} />
          )}
          <Stat label="源泉徴収税額 合計" value={yen(total.withholding)} />
          <Stat label="その他天引き 合計" value={yen(total.otherDeduction)} />
          <Stat label="差引支給額 合計" value={yen(total.net)} />
        </div>
        {breakdownUnknownMonths.length > 0 && (
          <p className="text-xs text-amber-700 mt-2">
            {breakdownUnknownMonths.map((m) => `${m}月`).join("・")}
            は内訳を記録する前に確定したため、タスク報酬・食事補助の内訳がありません(報酬額には含まれています)。
          </p>
        )}
        {confirmedGross !== total.gross && (
          <p className="text-xs text-gray-500 mt-2">
            うち確定済みの報酬額: {yen(confirmedGross)}
          </p>
        )}

        <div className="overflow-x-auto mt-6">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-400 border-b border-gray-200">
              <th className="py-2 pr-2 font-medium">月</th>
              <th className="py-2 px-2 font-medium">状態</th>
              <th className="py-2 px-2 font-medium text-right">タスク報酬</th>
              <th className="py-2 px-2 font-medium text-right">食事補助</th>
              <th className="py-2 px-2 font-medium text-right">報酬額</th>
              <th className="py-2 px-2 font-medium text-right">経費精算</th>
              {total.bonus > 0 && (
                <th className="py-2 px-2 font-medium text-right">特別支給</th>
              )}
              <th className="py-2 px-2 font-medium text-right">源泉徴収税額</th>
              <th className="py-2 px-2 font-medium text-right">その他天引き</th>
              <th className="py-2 pl-2 font-medium text-right">差引支給額</th>
              <th className="py-2 pl-4 font-medium w-1/5 print:hidden">推移</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className="border-b border-gray-50">
                <td className="py-2 pr-2 whitespace-nowrap">{m.month}月</td>
                <td className="py-2 px-2">
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full ${
                      m.status === "CONFIRMED"
                        ? "bg-green-100 text-green-700"
                        : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {statusLabel(m.status, m.gross + m.expense + m.bonus)}
                  </span>
                </td>
                <td className="py-2 px-2 text-right whitespace-nowrap">{opt(m.task)}</td>
                <td className="py-2 px-2 text-right whitespace-nowrap">{opt(m.meal)}</td>
                <td className="py-2 px-2 text-right font-medium whitespace-nowrap">{yen(m.gross)}</td>
                <td className="py-2 px-2 text-right whitespace-nowrap">{yen(m.expense)}</td>
                {total.bonus > 0 && (
                  <td className="py-2 px-2 text-right whitespace-nowrap">{yen(m.bonus)}</td>
                )}
                <td className="py-2 px-2 text-right whitespace-nowrap">{yen(m.withholding)}</td>
                <td className="py-2 px-2 text-right whitespace-nowrap">{yen(m.otherDeduction)}</td>
                <td className="py-2 pl-2 text-right whitespace-nowrap">{yen(m.net)}</td>
                <td className="py-2 pl-4 print:hidden">
                  <div className="h-2 rounded bg-gray-100">
                    <div
                      className="h-2 rounded bg-brand"
                      style={{ width: `${Math.max(0, (m.gross / maxGross) * 100)}%` }}
                    />
                  </div>
                </td>
              </tr>
            ))}
            <tr className="bg-gray-50 font-semibold">
              <td className="py-2 pr-2" colSpan={2}>
                合計
              </td>
              <td className="py-2 px-2 text-right">{yen(total.task)}</td>
              <td className="py-2 px-2 text-right">{yen(total.meal)}</td>
              <td className="py-2 px-2 text-right">{yen(total.gross)}</td>
              <td className="py-2 px-2 text-right">{yen(total.expense)}</td>
              {total.bonus > 0 && (
                <td className="py-2 px-2 text-right">{yen(total.bonus)}</td>
              )}
              <td className="py-2 px-2 text-right">{yen(total.withholding)}</td>
              <td className="py-2 px-2 text-right">{yen(total.otherDeduction)}</td>
              <td className="py-2 pl-2 text-right">{yen(total.net)}</td>
              <td className="print:hidden" />
            </tr>
          </tbody>
        </table>
        </div>

        <ul className="text-xs text-gray-500 mt-5 space-y-1 list-disc pl-4">
          <li>報酬額は天引き前の金額で、タスク報酬と食事補助(厚生費)の合計です。確定申告の「収入金額」には通常この報酬額を使います。</li>
          <li>経費精算は立替えた経費の払い戻し(厚生費)のため報酬額には含めず、差引支給額にだけ加算しています。</li>
          {total.bonus > 0 && (
            <li>特別支給はルーレットの当選額です。報酬額には含めていませんが、受け取ったお金なので、申告での扱い(収入に加えるかなど)は税務署や税理士に確認してください。</li>
          )}
          <li>源泉徴収税額は、天引きのうち項目名に「源泉徴収」を含むものの合計です。</li>
          <li>各月は給与月(タスクの支給月)ごとの集計で、実際の振込日とは異なる場合があります。</li>
          <li>本明細は社内システムによる参考資料です。法定の支払調書ではありません。</li>
        </ul>
      </div>
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-gray-200 px-3 py-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className={`mt-1 font-bold ${strong ? "text-xl text-brand" : "text-lg"}`}>{value}</p>
    </div>
  );
}
