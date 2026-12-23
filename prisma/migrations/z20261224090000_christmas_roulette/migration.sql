-- クリスマス特別ルーレット(開催設定と抽選記録)
CREATE TABLE "RouletteCampaign" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "jackpotUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RouletteCampaign_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RouletteSpin" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spinNo" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RouletteSpin_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RouletteSpin_userId_idx" ON "RouletteSpin"("userId");
-- 同じ人が同じ回を2度引けないようにする(二重クリック・同時アクセス対策)
CREATE UNIQUE INDEX "RouletteSpin_campaignId_userId_spinNo_key" ON "RouletteSpin"("campaignId", "userId", "spinNo");

ALTER TABLE "RouletteSpin" ADD CONSTRAINT "RouletteSpin_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "RouletteCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RouletteSpin" ADD CONSTRAINT "RouletteSpin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 給与確定時に凍結する特別支給(ルーレット当選額)
ALTER TABLE "Payroll" ADD COLUMN "bonusAmount" INTEGER;
