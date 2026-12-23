import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { settleJackpotIfNeeded } from "@/lib/roulette-campaign";
import { prisma } from "@/lib/db";
import { annualStatement, getSetting } from "@/lib/payroll";
import { formatDate, jstYearMonth } from "@/lib/format";
import { AnnualStatementView } from "./AnnualStatementView";

/** 年間報酬明細(確定申告用)。メンバーは自分、管理者はメンバーを選んで表示。 */
export default async function PayrollStatementPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; user?: string }>;
}) {
  const user = await requireUser();
  await settleJackpotIfNeeded(); // 期間終了後のルーレット10万円の繰り上げ当選
  const params = await searchParams;
  const nowYear = jstYearMonth().year;
  const parsed = Number(params.year);
  // 既定は前年(確定申告は翌年2〜3月に前年分を申告するため)
  const year =
    Number.isInteger(parsed) && parsed >= 2000 && parsed <= nowYear + 1
      ? parsed
      : nowYear - 1;

  const isAdmin = user.role === "ADMIN";
  const members = isAdmin
    ? await prisma.user.findMany({
        where: { role: "MEMBER" },
        orderBy: [{ active: "desc" }, { name: "asc" }],
        select: { id: true, name: true, active: true },
      })
    : [];

  // メンバーは常に自分。管理者は ?user= で指定(未指定なら先頭のメンバー)
  let targetId = user.id;
  if (isAdmin) {
    targetId = members.find((m) => m.id === params.user)?.id ?? members[0]?.id ?? "";
  }
  const target = targetId
    ? await prisma.user.findUnique({
        where: { id: targetId },
        select: { id: true, name: true },
      })
    : null;

  if (!target) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">年間報酬明細</h1>
        <p className="text-sm text-gray-500">対象のメンバーがいません。</p>
        <Link href="/payroll" className="text-sm text-brand underline">
          給与に戻る
        </Link>
      </div>
    );
  }

  const setting = await getSetting();
  const statement = await annualStatement(target.id, year, setting.defaultPayrollMethod);

  return (
    <AnnualStatementView
      statement={statement}
      memberName={target.name}
      memberId={target.id}
      companyName={setting.companyName}
      issuedOn={formatDate(new Date())}
      isAdmin={isAdmin}
      members={members}
      years={Array.from({ length: 6 }, (_, i) => nowYear - i)}
    />
  );
}
