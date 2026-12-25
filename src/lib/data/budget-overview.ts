// Budget (`resolveBudget`'s pick) vs ledger utfall per result unit and cost centre, the same
// figures as /ledger. Arithmetic in lib/budget/overview.ts.
import "server-only";

import { prisma } from "@/lib/server/db";
import { buildOverview, type OverviewUnit } from "@/lib/budget/overview";
import { budgetComparison, resolveBudget } from "@/lib/ledger/comparison";
import { financialYearIdForCalendarYear } from "@/lib/ledger";
import { getPrefixes, resultUnitForCode } from "@/lib/server/result-units";

export interface BudgetOverview {
  budgetId: string | null;
  units: OverviewUnit[];
}

export async function getBudgetOverview(year: number): Promise<BudgetOverview> {
  const [budgetId, fyId, prefixes, costCenters] = await Promise.all([
    resolveBudget(year),
    financialYearIdForCalendarYear(year),
    getPrefixes(),
    prisma.costCenter.findMany({ select: { code: true, name: true } }),
  ]);

  const [planned, booked] = await Promise.all([
    budgetId ? budgetComparison(budgetId) : null,
    fyId == null
      ? []
      : prisma.ledgerRow.groupBy({
          by: ["account", "costCenterCode"],
          where: { financialYear: fyId },
          _sum: { debit: true, credit: true },
        }),
  ]);

  const units = buildOverview(
    planned ?? [],
    booked.map((g) => ({
      account: g.account,
      costCenterCode: g.costCenterCode,
      debit: g._sum.debit ?? 0,
      credit: g._sum.credit ?? 0,
    })),
    (code) => resultUnitForCode(code, prefixes)?.resultUnitName ?? null,
    new Map(costCenters.map((c) => [c.code, c.name])),
  );

  return { budgetId, units };
}
