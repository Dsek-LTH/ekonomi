-- The checklist, its template and the checks that ticked it are replaced by one
-- list of tasks per year, whose stage a person sets. Nothing is carried over:
-- a year's list is made again with Starta.
DROP TABLE "ChecklistItem";
DROP TABLE "ChecklistTemplateItem";
DROP TYPE "ClosingCheck";

-- CreateEnum
CREATE TYPE "ClosingArea" AS ENUM ('EXPENSES', 'CARDS', 'SUPPLIER_INVOICES', 'INCOME', 'BOARD', 'STOCK', 'RECONCILIATION', 'REVIEW');

-- CreateEnum
CREATE TYPE "ClosingStage" AS ENUM ('TODO', 'DOING', 'DONE');

-- CreateTable
CREATE TABLE "ClosingTask" (
    "id" TEXT NOT NULL,
    "financialYear" INTEGER NOT NULL,
    "area" "ClosingArea",
    "title" TEXT NOT NULL DEFAULT '',
    "guide" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "stage" "ClosingStage" NOT NULL DEFAULT 'TODO',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "copiedFromId" TEXT,

    CONSTRAINT "ClosingTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClosingTask_financialYear_area_key" ON "ClosingTask"("financialYear", "area");

-- CreateIndex
CREATE INDEX "ClosingTask_copiedFromId_idx" ON "ClosingTask"("copiedFromId");

-- AddForeignKey
ALTER TABLE "ClosingTask" ADD CONSTRAINT "ClosingTask_copiedFromId_fkey" FOREIGN KEY ("copiedFromId") REFERENCES "ClosingTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
