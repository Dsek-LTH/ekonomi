-- The export lock an utlägg already has, on an income day: Fortnox cannot
-- delete a voucher made through the API, so a day must never be sent twice.

-- AlterTable
ALTER TABLE "IncomeReport" ADD COLUMN     "exportClaimState" "ExportClaimState",
ADD COLUMN     "exportClaimedAt" TIMESTAMP(3),
ADD COLUMN     "exportClaimedById" TEXT;

-- AddForeignKey
ALTER TABLE "IncomeReport" ADD CONSTRAINT "IncomeReport_exportClaimedById_fkey" FOREIGN KEY ("exportClaimedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
