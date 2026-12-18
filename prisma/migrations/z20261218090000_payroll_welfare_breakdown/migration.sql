-- 給与の内訳(タスク報酬 / 厚生費: 食事補助・経費精算)を確定時に凍結する
ALTER TABLE "Payroll" ADD COLUMN IF NOT EXISTS "taskAmount" INTEGER;
ALTER TABLE "Payroll" ADD COLUMN IF NOT EXISTS "mealAmount" INTEGER;
ALTER TABLE "Payroll" ADD COLUMN IF NOT EXISTS "expenseAmount" INTEGER;

-- 承認月で経費を集計するためのインデックス
CREATE INDEX IF NOT EXISTS "ExpenseRequest_status_decidedAt_idx" ON "ExpenseRequest"("status", "decidedAt");
