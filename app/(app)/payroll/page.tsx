import { requireUser } from "@/lib/auth";
import { settleJackpotIfNeeded } from "@/lib/roulette-campaign";
import { prisma } from "@/lib/db";
import {
  getSetting,
  getPaySchedule,
  computePayroll,
  memberMonthlyPayout,
  mealAllowanceForMonth,
  expensesForMonth,
  taskAmount,
  taskAmountDetail,
  lateInfo,
  TASK_REWARD_LABEL,
  deductionsForMonth,
  sumDeductions,
} from "@/lib/payroll";
import { formatDate, jstYearMonth } from "@/lib/format";
import { payMonthInfo } from "@/lib/pay-schedule";
import { PayDates } from "@/components/PayDates";
import { listPayoutChanges } from "@/lib/budget-adjust-data";
import { PayoutChangeRequests } from "@/components/PayoutChangeRequests";
import { AdvancePanel } from "@/components/AdvancePanel";
import { AdminAdvances } from "@/components/AdminAdvances";
import {
  advanceOffers,
  listAdvancesForAdmin,
  listMyAdvances,
  outstandingAdvance,
} from "@/lib/advance-data";
import { todayJst } from "@/lib/advance";
import { AdminPayroll } from "./AdminPayroll";
import { MemberPayroll } from "./MemberPayroll";

export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  const user = await requireUser();
  await settleJackpotIfNeeded(); // 期間終了後のルーレット10万円の繰り上げ当選
  const params = await searchParams;
  const jstNow = jstYearMonth();
  const year = params.year ? Number(params.year) : jstNow.year;
  const month = params.month ? Number(params.month) : jstNow.month;
  const setting = await getSetting();
  const payDates = (
    <PayDates year={year} month={month} info={payMonthInfo(await getPaySchedule(), { year, month })} />
  );
  // 自分あての「支払いの変更のお願い」と返事の記録(管理者が担当者のタスクもあるので全員に出す)
  const requests = (
    <PayoutChangeRequests items={await listPayoutChanges(user.id)} />
  );

  if (user.role === "ADMIN") {
    const members = await prisma.user.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
    });
    // この月の天引き(無効化されたメンバー分も一覧には出す)
    const deductions = await prisma.payrollDeduction.findMany({
      where: { year, month },
      include: { user: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }],
    });
    const deductionByUser = new Map<string, number>();
    for (const d of deductions) {
      deductionByUser.set(d.userId, (deductionByUser.get(d.userId) ?? 0) + d.amount);
    }

    const rows = await Promise.all(
      members.map(async (m) => {
        const saved = await prisma.payroll.findUnique({
          where: { userId_year_month: { userId: m.id, year, month } },
        });
        // 確定済みは凍結した内訳、未確定は最新の内訳(タスク報酬 / 食事補助 / 経費精算)
        const payout = await memberMonthlyPayout(
          m.id,
          year,
          month,
          setting.defaultPayrollMethod,
        );
        return {
          userId: m.id,
          name: m.name,
          payrollId: saved?.id ?? null,
          method: payout.method,
          savedAmount: saved?.amount ?? null,
          task: payout.task,
          meal: payout.meal,
          expense: payout.expense,
          bonus: payout.bonus,
          reward: payout.amount,
          total: payout.total,
          status: saved?.status ?? null,
          note: saved?.note ?? null,
          deduction: deductionByUser.get(m.id) ?? 0,
        };
      }),
    );

    const advances = await listAdvancesForAdmin();

    return (
      <div className="space-y-5">
        {requests}
        <AdminAdvances
          waiting={advances.waiting}
          recent={advances.recent}
          feeEnabled={setting.advanceFeeEnabled}
        />
        {payDates}
      <AdminPayroll
        year={year}
        month={month}
        defaultMethod={setting.defaultPayrollMethod}
        rows={rows}
        members={members.map((m) => ({ id: m.id, name: m.name }))}
        deductions={deductions.map((d) => ({
          id: d.id,
          userId: d.userId,
          userName: d.user.name,
          year: d.year,
          month: d.month,
          label: d.label,
          amount: d.amount,
          note: d.note,
        }))}
      />
      </div>
    );
  }

  // メンバー: 自分の給与
  const saved = await prisma.payroll.findUnique({
    where: { userId_year_month: { userId: user.id, year, month } },
  });
  const method = saved?.method ?? setting.defaultPayrollMethod;
  // 表示額は未確定なら最新のタスク・支給月から再計算(支給月変更に追従)
  const payout = await memberMonthlyPayout(
    user.id,
    year,
    month,
    setting.defaultPayrollMethod,
  );
  const { lines } = await computePayroll(user.id, year, month, method);
  const deductions = await deductionsForMonth(user.id, year, month);
  const [mealInfo, expenses] = await Promise.all([
    mealAllowanceForMonth(user.id, year, month),
    expensesForMonth(user.id, year, month),
  ]);

  const [offers, outstanding, myAdvances] = await Promise.all([
    advanceOffers(user.id),
    outstandingAdvance(user.id, todayJst()),
    listMyAdvances(user.id),
  ]);

  return (
    <div className="space-y-5">
      {requests}
      <AdvancePanel
        offers={offers}
        outstanding={outstanding}
        feeEnabled={setting.advanceFeeEnabled}
        items={myAdvances}
      />
      {payDates}
    <MemberPayroll
      year={year}
      month={month}
      method={method}
      task={payout.task}
      meal={payout.meal}
      expense={payout.expense}
      bonus={payout.bonus}
      total={payout.total}
      status={payout.status}
      mealInfo={{
        days: mealInfo.days,
        total: mealInfo.total,
        ratePermille: mealInfo.ratePermille,
        limit: mealInfo.limit,
        eligible: mealInfo.eligible,
      }}
      expenses={(payout.status === "CONFIRMED" && saved?.expenseAmount == null
        ? []
        : expenses.items
      ).map((x) => ({
        id: x.id,
        title: x.title,
        category: x.category,
        date: formatDate(x.incurredOn ?? x.decidedAt),
        amount: x.amount,
      }))}
      note={saved?.note ?? null}
      deductionTotal={sumDeductions(deductions)}
      deductions={deductions.map((d) => ({
        id: d.id,
        label: d.label,
        amount: d.amount,
        note: d.note,
      }))}
      tasks={lines.map(({ task: t, part }) => {
        const late = lateInfo(t);
        const base = taskAmount(t);
        return {
          id: `${t.id}-${part.index}`,
          title: t.title,
          rewardLabel: TASK_REWARD_LABEL[t.rewardType],
          detail: taskAmountDetail(t),
          base,
          payable: part.amount,
          penaltyLabel: late.label,
          // 分割払い: 全体の額と、何回目か
          split:
            part.count > 1
              ? { index: part.index, count: part.count, whole: Math.floor(base * late.mult) }
              : null,
        };
      })}
    />
    </div>
  );
}
