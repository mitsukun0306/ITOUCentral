-- 先送り・分割: 分割払いの2回目以降と、メンバーへの「支払いの変更のお願い」
CREATE TYPE "PayoutChangeKind" AS ENUM ('DEFER', 'SPLIT');
CREATE TYPE "PayoutChangeStatus" AS ENUM ('PENDING', 'AGREED', 'DECLINED', 'CANCELED');

CREATE TABLE "TaskInstallment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskInstallment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PayoutChangeRequest" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "PayoutChangeKind" NOT NULL,
    "status" "PayoutChangeStatus" NOT NULL DEFAULT 'PENDING',
    "amount" INTEGER NOT NULL,
    "fromYear" INTEGER NOT NULL,
    "fromMonth" INTEGER NOT NULL,
    "toYear" INTEGER,
    "toMonth" INTEGER,
    "newDueDate" TIMESTAMP(3),
    "parts" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "PayoutChangeRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TaskInstallment_taskId_idx" ON "TaskInstallment"("taskId");
CREATE INDEX "TaskInstallment_year_month_idx" ON "TaskInstallment"("year", "month");
CREATE INDEX "PayoutChangeRequest_userId_status_idx" ON "PayoutChangeRequest"("userId", "status");
CREATE INDEX "PayoutChangeRequest_taskId_idx" ON "PayoutChangeRequest"("taskId");

ALTER TABLE "TaskInstallment" ADD CONSTRAINT "TaskInstallment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayoutChangeRequest" ADD CONSTRAINT "PayoutChangeRequest_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PayoutChangeRequest" ADD CONSTRAINT "PayoutChangeRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
