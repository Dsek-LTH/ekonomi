// Undoing booking and exporting: unexport (EXPORTED -> BOOKED), reopen (BOOKED -> DRAFT) and
// delete (DRAFT or BOOKED -> gone). None of them touch Fortnox. An exported day can be neither
// reopened nor deleted: unexport it first.

import "server-only";

import { prisma } from "@/lib/server/db";
import { deleteObjectBestEffort } from "@/lib/server/storage";
import type { ExportClaimState, IncomeReportStatus } from "@/lib/domain/types";
import { exportLock } from "@/lib/domain/export-claim";
import { applied } from "@/lib/api/stale-write";
import { CLEARED } from "@/lib/server/export-claim";
import { sameLock } from "./export-claim";
import { isLegacyReport } from "./legacy";

export type LifecycleFailure =
  | { reason: "reportNotFound" }
  | { reason: "unexportOnlyExported"; status: IncomeReportStatus }
  | { reason: "reopenOnlyBooked"; status: IncomeReportStatus }
  /** Booked before the per-day voucher. */
  | { reason: "reopenLegacy" }
  /** Delete refuses while Fortnox still has the voucher. Unexport first. */
  | { reason: "deleteExportedFirst" }
  /** Being exported, or an export ended without an answer: Fortnox may hold the voucher. */
  | { reason: "exportInProgress" | "exportUncertain"; name: string };

type LifecycleResult = { ok: true } | ({ ok: false } & LifecycleFailure);

const LOCK = {
  exportClaimState: true,
  exportClaimedAt: true,
  exportClaimedBy: { select: { name: true } },
} as const;

function lockFailure(report: {
  exportClaimState: ExportClaimState | null;
  exportClaimedAt: Date | null;
  exportClaimedBy: { name: string } | null;
}): ({ ok: false } & LifecycleFailure) | null {
  const lock = exportLock(report.exportClaimState, report.exportClaimedAt, Date.now());
  if (lock === "free") return null;
  return {
    ok: false,
    reason: lock === "exporting" ? "exportInProgress" : "exportUncertain",
    name: report.exportClaimedBy?.name ?? "-",
  };
}

/** Forget the Fortnox voucher. The voucher stays in Fortnox, so this is for the treasury roles who can reverse it there. */
export async function unexportIncomeReport(id: string): Promise<LifecycleResult> {
  const report = await prisma.incomeReport.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  if (!report) return { ok: false, reason: "reportNotFound" };
  if (report.status !== "EXPORTED") {
    return { ok: false, reason: "unexportOnlyExported", status: report.status };
  }

  await prisma.$transaction(async (tx) => {
    // Still exported when the write lands, so two people undoing the same export cannot both win.
    applied(
      await tx.incomeReport.updateMany({
        where: { id, status: "EXPORTED" },
        data: { status: "BOOKED" },
      }),
      "income.changedMeanwhile",
    );
    await tx.verification.updateMany({
      where: { incomeReportId: id },
      data: { fortnoxSeries: null, fortnoxNumber: null, fortnoxYear: null, exportedAt: null },
    });
  });

  return { ok: true };
}

/**
 * BOOKED -> DRAFT, deleting the verifikation and its stored document (the next booking renders a
 * fresh one).
 */
export async function reopenIncomeReport(id: string): Promise<LifecycleResult> {
  const report = await prisma.incomeReport.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      documentKey: true,
      source: true,
      resultUnitId: true,
      ...LOCK,
    },
  });
  if (!report) return { ok: false, reason: "reportNotFound" };
  // A legacy day would come back as a draft the booking screen cannot book.
  if (isLegacyReport(report)) return { ok: false, reason: "reopenLegacy" };
  // EXPORTED is not reopenable: unexport first.
  if (report.status !== "BOOKED") {
    return { ok: false, reason: "reopenOnlyBooked", status: report.status };
  }
  const locked = lockFailure(report);
  if (locked) return locked;

  await prisma.$transaction(async (tx) => {
    // On the lock as it was read, so an export that started since keeps its voucher.
    const reopened = await tx.incomeReport.updateMany({
      where: { ...sameLock(report), status: "BOOKED" },
      // Unreviewed again.
      data: {
        ...CLEARED,
        status: "DRAFT",
        documentKey: null,
        documentFilename: null,
        reviewedById: null,
        reviewedAt: null,
      },
    });
    applied(reopened, "income.changedMeanwhile");
    await tx.verification.deleteMany({ where: { incomeReportId: id } });
  });

  // After the row and best-effort: an orphan object is collectable, a row pointing at a missing one 404s.
  if (report.documentKey) await deleteObjectBestEffort(report.documentKey);

  return { ok: true };
}

/** Removes the report, its lines and verifikation (cascade) and the stored PDF. Refused while exported, since Fortnox would hold a voucher this app has no record of. */
export async function deleteIncomeReport(id: string): Promise<LifecycleResult> {
  const report = await prisma.incomeReport.findUnique({
    where: { id },
    select: { id: true, status: true, documentKey: true, ...LOCK },
  });
  if (!report) return { ok: false, reason: "reportNotFound" };
  if (report.status === "EXPORTED") return { ok: false, reason: "deleteExportedFirst" };
  const locked = lockFailure(report);
  if (locked) return locked;

  applied(
    await prisma.incomeReport.deleteMany({ where: { ...sameLock(report), status: report.status } }),
    "income.changedMeanwhile",
  );
  if (report.documentKey) await deleteObjectBestEffort(report.documentKey);

  return { ok: true };
}
