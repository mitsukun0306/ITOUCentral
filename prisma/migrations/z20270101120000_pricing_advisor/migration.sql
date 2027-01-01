-- 料金提案AI: 開発部の月次予算と、AI によるタスク料金の提案
CREATE TYPE "BudgetSource" AS ENUM ('MANUAL', 'YORISOI');

CREATE TABLE "MonthlyBudget" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "source" "BudgetSource" NOT NULL DEFAULT 'MANUAL',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthlyBudget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MonthlyBudget_year_month_key" ON "MonthlyBudget"("year", "month");

CREATE TABLE "PricingProposal" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "budget" INTEGER NOT NULL,
    "committed" INTEGER NOT NULL,
    "engine" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PricingProposal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PricingProposal_year_month_createdAt_idx" ON "PricingProposal"("year", "month", "createdAt");
