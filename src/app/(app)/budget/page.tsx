import { requireUser } from "@/lib/server/current-user";
import { getBudgetSummaries, getEvaluatedBudget } from "@/lib/data/budget";
import { budgetLabel, snapshotOf, snapshotTotals, type Totals } from "@/lib/budget/compare";
import { getFiscalYear } from "@/lib/server/fiscal-year";
import { BudgetListClient } from "./budget-list-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("budget");

export default async function BudgetListPage() {
  // Every signed-in member may read (canAccessBudget); writes are gated in lib/budget/access.ts.
  await requireUser();

  const [budgets, fiscal] = await Promise.all([getBudgetSummaries(), getFiscalYear()]);
  const year = fiscal ? Number(fiscal.fromDate.slice(0, 4)) : null;

  // Every budget's headline figures, evaluated as the compare view does (no ledger): the year's on show, and any year's
  // the search finds. Two or three a year, so a section's whole history is a few dozen at most.
  const evaluated = await Promise.all(
    budgets.map((b) => getEvaluatedBudget(b.id, { actuals: false })),
  );
  const totals: Record<string, Totals> = {};
  for (const b of evaluated) {
    if (b) totals[b.id] = snapshotTotals(snapshotOf(b, budgetLabel(b)));
  }

  return <BudgetListClient budgets={budgets} year={year} totals={totals} />;
}
