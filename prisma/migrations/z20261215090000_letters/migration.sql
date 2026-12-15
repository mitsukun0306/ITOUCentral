-- おてがみBOX(管理者 → メンバーへのメッセージ / 事務手続き)
DO $$ BEGIN
    CREATE TYPE "LetterKind" AS ENUM ('MESSAGE', 'PROCEDURE');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE "ProcedureType" AS ENUM ('NDA');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "Letter" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "senderId" TEXT,
    "senderName" TEXT NOT NULL,
    "kind" "LetterKind" NOT NULL DEFAULT 'MESSAGE',
    "procedureType" "ProcedureType",
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "signedName" TEXT,
    "signatureImage" BYTEA,
    "signatureMime" TEXT,
    "signedBodyHash" TEXT,
    "signedIp" TEXT,
    "signedUserAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Letter_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Letter_recipientId_createdAt_idx" ON "Letter"("recipientId", "createdAt");
CREATE INDEX IF NOT EXISTS "Letter_createdAt_idx" ON "Letter"("createdAt");

DO $$ BEGIN
    ALTER TABLE "Letter" ADD CONSTRAINT "Letter_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
