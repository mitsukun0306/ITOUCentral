-- 同意書(おてがみBOX): 項目ごとの同意 + 本人確認(パスワード再入力・本名の一致)+ 同意しない選択
ALTER TYPE "ProcedureType" ADD VALUE IF NOT EXISTS 'CONSENT';

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "legalName" TEXT;

ALTER TABLE "Letter" ADD COLUMN IF NOT EXISTS "identityMethod" TEXT;
ALTER TABLE "Letter" ADD COLUMN IF NOT EXISTS "agreedItems" INTEGER;
ALTER TABLE "Letter" ADD COLUMN IF NOT EXISTS "declinedAt" TIMESTAMP(3);
ALTER TABLE "Letter" ADD COLUMN IF NOT EXISTS "declineReason" TEXT;
