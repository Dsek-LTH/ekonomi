// Sync the chart of accounts from Fortnox into the local Account table.
import { NextResponse } from "next/server";
import { canAccessSettings } from "@/lib/domain/permissions";
import { syncAccounts, syncFinancialYears, yearContaining } from "@/lib/fortnox/sync";
import { fail } from "@/lib/api/guard";
import { fortnoxFailure, gateFortnoxService } from "@/lib/api/fortnox-route";

export async function POST() {
  const g = await gateFortnoxService(canAccessSettings, "auth.adminSyncChart");
  if (!g.ok) return g.res;

  try {
    // The chart is per financial year: the one containing today, else the newest.
    const years = await syncFinancialYears(g.token);
    const target = yearContaining(years);
    if (!target) {
      return fail(409, "fortnox.noFinancialYears");
    }

    const result = await syncAccounts(g.token, target.id);
    return NextResponse.json(result);
  } catch (e) {
    return fortnoxFailure(e);
  }
}
