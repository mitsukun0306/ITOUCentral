import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatDateTime, jstYearMonth } from "@/lib/format";
import { taskAmount, taskAmountDetail } from "@/lib/reward";
import { yorisoiConfigured } from "@/lib/funds";
import { pricingAiConfigured } from "@/lib/pricing-ai";
import { loadPricingPicture } from "@/lib/pricing-data";
import type { ProposalItem } from "@/lib/pricing";
import { listPayoutChanges, loadBudgetDefer } from "@/lib/budget-adjust-data";
import { PricingAdvisor } from "./PricingAdvisor";
import { BudgetAdjust } from "./BudgetAdjust";

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  const user = await requireUser();
  if (user.role !== "ADMIN") redirect("/dashboard");

  const params = await searchParams;
  const now = jstYearMonth();
  const y = Number(params.year);
  const m = Number(params.month);
  const year = Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : now.year;
  const month = Number.isInteger(m) && m >= 1 && m <= 12 ? m : now.month;

  const [picture, adjust, requests, latest] = await Promise.all([
    loadPricingPicture(year, month),
    loadBudgetDefer(year, month),
    listPayoutChanges(),
    prisma.pricingProposal.findFirst({
      where: { year, month },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const taskById = new Map(picture.openTasks.map((t) => [t.id, t]));

  return (
    <div className="space-y-5 max-w-4xl">
    <PricingAdvisor
      year={year}
      month={month}
      yorisoiReady={yorisoiConfigured()}
      aiReady={pricingAiConfigured()}
      budget={
        picture.budget && {
          amount: picture.budget.amount,
          source: picture.budget.source,
          note: picture.budget.note,
          updatedAt: formatDateTime(picture.budget.updatedAt),
        }
      }
      committed={picture.committed}
      available={picture.available}
      openTotal={picture.openTotal}
      tasks={picture.openTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        assigned: t.assigned,
        amount: taskAmount(t),
        detail: taskAmountDetail(t),
      }))}
      proposal={
        latest && {
          id: latest.id,
          byAi: latest.engine !== "rule",
          createdAt: formatDateTime(latest.createdAt),
          budget: latest.budget,
          summary: latest.summary,
          items: (latest.items as ProposalItem[]).map((i) => {
            const t = taskById.get(i.taskId);
            const current = t ? taskAmount(t) : null;
            return {
              ...i,
              // 今のタスクの状態(提案後に完了・削除・金額変更されていないか)
              current,
              assigned: t?.assigned ?? false,
              inProgress: t?.status === "IN_PROGRESS",
            };
          }),
        }
      }
    />
    <BudgetAdjust year={year} month={month} view={adjust} requests={requests} />
    </div>
  );
}
