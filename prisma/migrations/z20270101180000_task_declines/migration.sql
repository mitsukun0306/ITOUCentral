-- タスクの依頼を断った記録
CREATE TABLE "TaskDecline" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskDecline_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TaskDecline_taskId_createdAt_idx" ON "TaskDecline"("taskId", "createdAt");
CREATE INDEX "TaskDecline_userId_idx" ON "TaskDecline"("userId");

ALTER TABLE "TaskDecline" ADD CONSTRAINT "TaskDecline_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TaskDecline" ADD CONSTRAINT "TaskDecline_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
