-- DropIndex
DROP INDEX "GroupRole_group_idx";

-- DropIndex
DROP INDEX "GroupResultUnit_group_idx";

-- DropIndex
DROP INDEX "RoleCapability_role_idx";

-- DropIndex
DROP INDEX "BudgetVariable_budgetId_idx";

-- DropIndex
DROP INDEX "BudgetCostCenter_budgetId_idx";

-- DropIndex
DROP INDEX "BudgetAccount_budgetCostCenterId_idx";

-- DropIndex
DROP INDEX "BudgetChange_budgetId_idx";

-- DropIndex
DROP INDEX "MileageRate_validFrom_idx";

-- DropIndex
DROP INDEX "StockPlaceGroup_group_idx";

-- DropIndex
DROP INDEX "StockEntry_eventId_idx";

-- AlterTable
ALTER TABLE "FortnoxConnection" DROP COLUMN "tokenType";

-- AlterTable
ALTER TABLE "FortnoxUserSession" DROP COLUMN "fortnoxUserEmail";

-- AlterTable
ALTER TABLE "FortnoxSync" DROP COLUMN "lastResult";

-- AlterTable
ALTER TABLE "Expense" DROP COLUMN "currency";

-- AlterTable
ALTER TABLE "BankTransaction" DROP COLUMN "currency";

-- AlterTable
ALTER TABLE "GmailSync" DROP COLUMN "connectedAddress";

-- AlterTable
ALTER TABLE "StockChange" DROP COLUMN "fromUnitCostOre",
DROP COLUMN "toUnitCostOre";

-- AlterTable
ALTER TABLE "SupplierInvoice" DROP COLUMN "currency";

