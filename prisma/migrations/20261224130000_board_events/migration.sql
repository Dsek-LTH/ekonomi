-- CreateEnum
CREATE TYPE "BoardEventKind" AS ENUM ('LOGGED', 'REMOVED');

-- CreateTable
CREATE TABLE "BoardEvent" (
    "id" TEXT NOT NULL,
    "kind" "BoardEventKind" NOT NULL,
    "memberId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "unitPriceOre" INTEGER NOT NULL,
    "takenOn" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoardEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BoardEvent_memberId_createdAt_idx" ON "BoardEvent"("memberId", "createdAt");

-- AddForeignKey
ALTER TABLE "BoardEvent" ADD CONSTRAINT "BoardEvent_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardEvent" ADD CONSTRAINT "BoardEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What is already logged. What was removed before this is not known here.
INSERT INTO "BoardEvent" ("id", "kind", "memberId", "actorId", "productName", "qty", "unitPriceOre", "takenOn", "createdAt")
SELECT 'bev_' || w."id", 'LOGGED', w."memberId", w."loggedById", p."name", w."qty", w."unitPriceOre", e."occurredAt", w."createdAt"
FROM "BoardWithdrawal" w
JOIN "StockEntry" e ON e."id" = w."entryId"
JOIN "StockProduct" p ON p."id" = e."productId";
