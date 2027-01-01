-- 報酬の前払い(本人の承諾つき)と、その精算の天引き
CREATE TYPE "AdvanceStatus" AS ENUM ('REQUESTED', 'PAID', 'REJECTED', 'CANCELED');

CREATE TABLE "AdvanceRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "fee" INTEGER NOT NULL,
    "payDate" TEXT NOT NULL,
    "status" "AdvanceStatus" NOT NULL DEFAULT 'REQUESTED',
    "consentAt" TIMESTAMP(3) NOT NULL,
    "consentText" TEXT NOT NULL,
    "paidFee" INTEGER,
    "paidAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "deductionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdvanceRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdvanceRequest_deductionId_key" ON "AdvanceRequest"("deductionId");
CREATE INDEX "AdvanceRequest_userId_status_idx" ON "AdvanceRequest"("userId", "status");
CREATE INDEX "AdvanceRequest_userId_year_month_idx" ON "AdvanceRequest"("userId", "year", "month");
CREATE INDEX "AdvanceRequest_status_idx" ON "AdvanceRequest"("status");

ALTER TABLE "AdvanceRequest" ADD CONSTRAINT "AdvanceRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdvanceRequest" ADD CONSTRAINT "AdvanceRequest_deductionId_fkey" FOREIGN KEY ("deductionId") REFERENCES "PayrollDeduction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 前払いの手数料は、最初はオフ(0円)
ALTER TABLE "Setting" ADD COLUMN "advanceFeeEnabled" BOOLEAN NOT NULL DEFAULT false;
