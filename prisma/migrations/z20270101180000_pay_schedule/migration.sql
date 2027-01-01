-- 給与の締め日と支給日のルール(既定: 月末締め・翌月25日払い、2027-01-01 JST から)
ALTER TABLE "Setting"
  ADD COLUMN "payrollClosingDay" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "payrollPayDay" INTEGER NOT NULL DEFAULT 25,
  ADD COLUMN "payrollPayNextMonth" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "payrollRuleFrom" TIMESTAMP(3) NOT NULL DEFAULT '2026-12-31 15:00:00'::timestamp;

-- ルールの開始(2027-01-01 JST)以後にすでに完了していて、支給月の指定がないタスクは、
-- いま画面に出ている月(完了した月)のまま払う。新しいルール(翌月払い)で支給が1か月遅れないようにするため。
UPDATE "Task"
SET "payoutYear" = EXTRACT(YEAR FROM ("completedAt" + INTERVAL '9 hours'))::int,
    "payoutMonth" = EXTRACT(MONTH FROM ("completedAt" + INTERVAL '9 hours'))::int
WHERE "status" = 'DONE'
  AND "payoutMonth" IS NULL
  AND "completedAt" >= '2026-12-31 15:00:00'::timestamp;
