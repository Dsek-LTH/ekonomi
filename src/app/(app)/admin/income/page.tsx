import { getTranslations } from "next-intl/server";

import { PageShell } from "@/components/page-shell";
import { getActiveAccounts } from "@/lib/data/accounts";
import { getCostCenters } from "@/lib/data/cost-centers";
import { getIncomeConfig } from "@/lib/data/income-config";
import { getResultUnits } from "@/lib/data/result-units";
import { canAccessSettings } from "@/lib/domain/permissions";
import { zettleConfigured } from "@/lib/income/zettle-client";
import { incomeSetupSteps } from "@/lib/income/setup";
import { requirePage } from "@/lib/server/current-user";

import { IncomeSettingsClient } from "./income-settings-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("salesSettings");

export default async function AdminIncomePage() {
  await requirePage(canAccessSettings);
  const t = await getTranslations("admin.income");

  const [config, resultUnits, setup] = await Promise.all([
    getIncomeConfig(),
    getResultUnits(),
    incomeSetupSteps(),
  ]);

  // What is chosen stays on offer when it is retired, or its picker would look empty while it is still set.
  const { settings } = config;
  const units = resultUnits.flatMap((u) => u.income ?? []);
  const [allCentres, accounts] = await Promise.all([
    getCostCenters(),
    getActiveAccounts([
      settings.zettleClearingAccount,
      settings.swishClearingAccount,
      settings.zettleFeeAccount,
      settings.incomeFallbackAccount,
      ...units.flatMap((u) => u.prefixes.map((p) => p.account)),
    ]),
  ]);
  const chosen = new Set(
    units.flatMap((u) => [u.defaultCostCenterId, ...u.prefixes.map((p) => p.costCenterId)]),
  );
  const costCenters = allCentres.filter(
    (c) => c.active || chosen.has(c.id) || c.code === settings.zettleFeeCostCenterCode,
  );

  return (
    <PageShell title={t("title")}>
      <IncomeSettingsClient
        config={config}
        resultUnits={resultUnits}
        costCenters={costCenters}
        accounts={accounts}
        setup={setup}
        serviceConfigured={zettleConfigured()}
      />
    </PageShell>
  );
}
