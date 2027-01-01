import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  getBenefitToggles,
  getPaySchedule,
  mealAllowanceForMonth,
} from "@/lib/payroll";
import { jpDay, payMonthInfo, payrollMonthOf, payrollRanges } from "@/lib/pay-schedule";
import { jstDayStart, jstYearMonth } from "@/lib/format";
import { BenefitsPanel } from "./BenefitsPanel";
import { purgeOldMealReceipts } from "./actions";

export default async function BenefitsPage() {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";

  // 承認/却下から1週間経過した領収書画像を機会的に削除(容量対策)
  await purgeOldMealReceipts();

  // 管理者が設定でオフにした項目。メンバーには「ごめんなさい」表示のみでデータは取得しない
  const toggles = await getBenefitToggles();
  const show = {
    retreat: isAdmin || toggles.retreat,
    expense: isAdmin || toggles.expense,
    meal: isAdmin || toggles.meal,
  };

  const todayStart = jstDayStart();
  const { year, month } = jstYearMonth();

  // 食事補助: 今日が入る締めの期間(= 次に締まる支給月)の、自分の記録と補助情報
  const schedule = await getPaySchedule();
  const payMonth = payrollMonthOf(schedule, new Date());
  const mealRanges = payrollRanges(schedule, payMonth);
  const meals = show.meal
    ? await prisma.mealRecord.findMany({
        where: {
          userId: user.id,
          OR: mealRanges.map(([gte, lt]) => ({ date: { gte, lt } })),
        },
        orderBy: { date: "desc" },
      })
    : [];
  const mealInfo = await mealAllowanceForMonth(user.id, payMonth.year, payMonth.month);
  const payInfo = payMonthInfo(schedule, payMonth);
  const mealPayNote =
    payInfo.applies && payInfo.period
      ? `${jpDay(payInfo.period.start)}〜${jpDay(payInfo.period.end)}の食事と、その間に承認された経費は、${payMonth.year}年${payMonth.month}月分の給与として${jpDay(payInfo.payDate)}に支給します(${payInfo.label})。`
      : null;

  // 管理者: 全メンバーの食事補助申請履歴(直近50件)
  const allMeals = isAdmin
    ? await prisma.mealRecord.findMany({
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: 50,
        include: { user: { select: { name: true } } },
      })
    : [];

  // イベントは今日以降を優先しつつ全件(過去も見えるように昇順)
  const events = show.retreat
    ? await prisma.retreatEvent.findMany({
        orderBy: { startDate: "asc" },
      })
    : [];

  const expenses = show.expense
    ? await prisma.expenseRequest.findMany({
        where: isAdmin ? {} : { userId: user.id },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        include: { user: { select: { name: true } } },
      })
    : [];

  return (
    <BenefitsPanel
      isAdmin={isAdmin}
      toggles={toggles}
      events={events.map((e) => ({
        id: e.id,
        title: e.title,
        description: e.description,
        location: e.location,
        startDate: e.startDate.toISOString(),
        endDate: e.endDate ? e.endDate.toISOString() : null,
        upcoming: e.startDate >= todayStart,
      }))}
      expenses={expenses.map((x) => ({
        id: x.id,
        userName: x.user.name,
        title: x.title,
        amount: x.amount,
        category: x.category,
        incurredOn: x.incurredOn ? x.incurredOn.toISOString() : null,
        note: x.note,
        status: x.status,
        createdAt: x.createdAt.toISOString(),
      }))}
      year={year}
      month={month}
      meals={meals.map((m) => ({
        id: m.id,
        date: m.date.toISOString(),
        amount: m.amount,
        hasReceipt: !!m.receiptImage,
        status: m.status,
      }))}
      mealInfo={mealInfo}
      mealPayNote={mealPayNote}
      allMeals={allMeals.map((m) => ({
        id: m.id,
        userName: m.user.name,
        date: m.date.toISOString(),
        amount: m.amount,
        hasReceipt: !!m.receiptImage,
        createdAt: m.createdAt.toISOString(),
        status: m.status,
      }))}
    />
  );
}
