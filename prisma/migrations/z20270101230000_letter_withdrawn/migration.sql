-- 同意書の送り直し: 未対応の前の版を取り下げた日時(記録は残す)
ALTER TABLE "Letter" ADD COLUMN IF NOT EXISTS "withdrawnAt" TIMESTAMP(3);
