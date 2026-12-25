import "server-only";

import { getActiveAccounts } from "@/lib/data/accounts";
import { getActiveCostCenters } from "@/lib/data/cost-centers";
import { getActiveProjects } from "@/lib/data/projects";
import type { IncomeReportRow } from "@/lib/data/income";
import { getIncomeSettings, type IncomeSettingsRow } from "@/lib/data/income-config";
import type { AccountRecord, CostCenter, ProjectRecord } from "@/lib/domain/types";

interface IncomeReviewContext {
  settings: IncomeSettingsRow;
  costCenters: CostCenter[];
  accounts: AccountRecord[];
  projects: ProjectRecord[];
}

/** The pickers offer active accounts and cost centres plus whatever the days in front already point at, so retiring one does not strand assigned takings. */
export async function loadReviewContext(
  reports: readonly IncomeReportRow[],
): Promise<IncomeReviewContext> {
  const settings = await getIncomeSettings();

  const [costCenters, accounts, projects] = await Promise.all([
    // Whatever the lines point at counts, retired or not, so the reviewer can see why the day will not book.
    getActiveCostCenters(
      reports.flatMap((d) => [
        ...d.lines.flatMap((l) => (l.costCenterCode ? [l.costCenterCode] : [])),
        ...(d.manual?.rows.flatMap((r) => (r.costCenterCode ? [r.costCenterCode] : [])) ?? []),
      ]),
    ),
    getActiveAccounts([
      settings.zettleClearingAccount,
      settings.swishClearingAccount,
      settings.zettleFeeAccount,
      ...reports.flatMap((d) => d.lines.map((l) => l.account)),
      ...reports.flatMap((d) => d.manual?.rows.map((r) => r.account) ?? []),
    ]),
    getActiveProjects(),
  ]);

  return {
    settings,
    costCenters,
    accounts,
    projects,
  };
}
