// An income day's export lock. The same rules as an utlägg's (lib/domain/export-claim.ts says what a lock means,
// lib/server/export-claim.ts holds the utlägg's): its identity is `exportClaimedAt`, and every later write names it.
import "server-only";

import type { NextResponse } from "next/server";
import { fail } from "@/lib/api/guard";
import { exportLock } from "@/lib/domain/export-claim";
import type { ExportClaimState } from "@/lib/domain/types";
import { prisma } from "@/lib/server/db";
import { CLEARED } from "@/lib/server/export-claim";

/** A lock this export holds. Pass it to every later step. */
export type IncomeClaim = { reportId: string; token: Date };

/** What a route has to read to judge the lock. */
interface LockColumns {
  id: string;
  exportClaimState: ExportClaimState | null;
  exportClaimedAt: Date | null;
}

/** The lock as it was read, for a conditional write: matches nothing once somebody has taken or moved it since. */
export const sameLock = (r: LockColumns) => ({
  id: r.id,
  exportClaimState: r.exportClaimState,
  exportClaimedAt: r.exportClaimedAt,
});

/** Take the lock on the day as it was read, or say why not. A day changed since then is not exported. */
export async function claimIncomeExport(
  report: LockColumns & { updatedAt: Date; exportClaimedBy: { name: string } | null },
  userId: string,
): Promise<{ ok: true; claim: IncomeClaim } | { ok: false; res: NextResponse }> {
  const lock = exportLock(report.exportClaimState, report.exportClaimedAt, Date.now());
  if (lock !== "free") {
    return {
      ok: false,
      res: fail(409, lock === "exporting" ? "income.exportInProgress" : "income.exportUncertain", {
        values: { name: report.exportClaimedBy?.name ?? "-" },
      }),
    };
  }
  const token = new Date();
  const { count } = await prisma.incomeReport.updateMany({
    where: { ...sameLock(report), status: "BOOKED", updatedAt: report.updatedAt },
    data: { exportClaimedById: userId, exportClaimedAt: token, exportClaimState: "CLAIMED" },
  });
  return count === 1
    ? { ok: true, claim: { reportId: report.id, token } }
    : { ok: false, res: fail(409, "income.changedMeanwhile") };
}

/** Say, and commit, that Fortnox is about to be asked. False when the lock is no longer ours: send nothing. */
export async function markIncomeSent({ reportId, token }: IncomeClaim): Promise<boolean> {
  const { count } = await prisma.incomeReport.updateMany({
    where: { id: reportId, exportClaimedAt: token, exportClaimState: "CLAIMED" },
    data: { exportClaimState: "SENT" },
  });
  return count === 1;
}

/** The request came back with no clear answer. Kept, and flagged. */
export async function markIncomeUncertain({ reportId, token }: IncomeClaim): Promise<void> {
  await prisma.incomeReport.updateMany({
    where: { id: reportId, exportClaimedAt: token },
    data: { exportClaimState: "UNCERTAIN" },
  });
}

/** Let go because no voucher was made. Only this export's own lock. */
export async function releaseIncomeExport({ reportId, token }: IncomeClaim): Promise<void> {
  await prisma.incomeReport.updateMany({
    where: { id: reportId, exportClaimedAt: token },
    data: CLEARED,
  });
}
