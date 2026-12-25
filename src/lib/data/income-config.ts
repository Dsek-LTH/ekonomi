import "server-only";

import { oreToSEK } from "@/lib/domain/money";
import { prisma } from "@/lib/server/db";
import {
  loadBookkeepingSettings,
  type BookkeepingSettingsValues,
} from "@/lib/server/bookkeeping-settings";

interface SwishFallbackRow {
  /** SEK, for display. The database keeps öre. */
  amount: number;
  message: string;
}

// Null is "not chosen yet". See lib/server/bookkeeping-settings.ts.
export type IncomeSettingsRow = Omit<
  BookkeepingSettingsValues,
  "bankAccount" | "memberDebtAccount" | "expenseVoucherSeries"
>;

export interface IncomeConfigView {
  fallbacks: SwishFallbackRow[];
  settings: IncomeSettingsRow;
}

/** The settings the booking screen needs, read from the same row the booking route reads, with no defaults. */
export async function getIncomeSettings(): Promise<IncomeSettingsRow> {
  return incomeSettingsRow(await loadBookkeepingSettings());
}

function incomeSettingsRow(row: BookkeepingSettingsValues): IncomeSettingsRow {
  return {
    zettleClearingAccount: row.zettleClearingAccount,
    swishClearingAccount: row.swishClearingAccount,
    zettleFeeAccount: row.zettleFeeAccount,
    zettleFeeCostCenterId: row.zettleFeeCostCenterId,
    zettleFeeCostCenterCode: row.zettleFeeCostCenterCode,
    incomeVoucherSeries: row.incomeVoucherSeries,
    incomeFallbackIncomeId: row.incomeFallbackIncomeId,
    incomeFallbackAccount: row.incomeFallbackAccount,
  };
}

export async function getIncomeConfig(): Promise<IncomeConfigView> {
  const [settings, fallbacks] = await Promise.all([
    loadBookkeepingSettings(),
    prisma.swishAmountFallback.findMany({ orderBy: { amount: "asc" } }),
  ]);

  return {
    fallbacks: fallbacks.map((f) => ({ amount: oreToSEK(f.amount), message: f.message })),
    settings: incomeSettingsRow(settings),
  };
}
