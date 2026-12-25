// Rendering the intäktsräkning (typst, lib/income/render.ts) and storing it. Render on demand,
// store at booking, because from then on the document is evidence behind a ledger figure and
// export attaches those same bytes to the Fortnox voucher. The document's address carries the
// report's `updatedAt`, since review edits change the page.

import "server-only";

import { prisma } from "@/lib/server/db";
import { incomeDocumentKey, putObject } from "@/lib/server/storage";

import { buildIncomeDocumentData } from "./document-data";
import { isLegacyReport } from "./legacy";
import { voucherBasis, type ManualVoucherRow } from "./manual-voucher";
import { renderIncomePdf } from "./render";
import { isoDay } from "@/lib/domain/date";

/** Why a report has no document. Each is a message key under `errors.income`. */
export type DocumentFailure =
  | { reason: "reportNotFound" }
  /** Booked before the per-day voucher, and stored then. */
  | { reason: "legacyReport" }
  | { reason: "renderFailed"; detail: string }
  | { reason: "storeFailed" }
  /** The day was changed or booked while its document was drawn. */
  | { reason: "changedMeanwhile" };

export type RenderedDocument = { ok: true; bytes: Uint8Array; filename: string };
/** `updatedAt` is the report's version once its document is stored. */
export type StoredDocument = { ok: true; key: string; filename: string; updatedAt: Date };

export type RenderResult = RenderedDocument | ({ ok: false } & DocumentFailure);
export type StoreResult = StoredDocument | ({ ok: false } & DocumentFailure);

/** Who a rendered report is attested by. */
interface DocumentAttestation {
  name: string;
  studentId: string;
}

/**
 * Render a report to PDF bytes, attested by `attestation`: the reviewer (while a draft, whoever is
 * looking). Once booked the stored document is used and never re-rendered.
 */
export async function renderIncomeDocument(
  reportId: string,
  attestation: DocumentAttestation,
): Promise<RenderResult> {
  const report = await prisma.incomeReport.findUnique({
    where: { id: reportId },
    include: {
      lines: {
        orderBy: { sortOrder: "asc" },
        include: {
          costCenter: { select: { id: true, code: true, name: true } },
          resultUnit: { select: { name: true, income: { select: { properName: true } } } },
        },
      },
    },
  });
  if (!report) return { ok: false, reason: "reportNotFound" };
  // An old report's document is read from storage, not redrawn.
  if (isLegacyReport(report) || report.source === "ZETTLE_FEE") {
    return { ok: false, reason: "legacyReport" };
  }

  const date = isoDay(report.date);
  const paymentType = report.source === "SWISH" ? "swish" : "zettle";
  const filename = `${paymentType}-${date}.pdf`;

  // A hand-written kontering is what gets booked, unless the lines changed under it (then booking refuses it).
  const manual =
    report.manualVoucher && report.manualVoucherBasis === voucherBasis(report.lines, report.total)
      ? (report.manualVoucher as unknown as ManualVoucherRow[])
      : null;
  const centres = manual
    ? await prisma.costCenter.findMany({
        where: { id: { in: manual.flatMap((r) => r.costCenterId ?? []) } },
        select: { id: true, code: true, name: true },
      })
    : [];
  const centreById = new Map(centres.map((c) => [c.id, c]));

  const data = buildIncomeDocumentData({
    kontering: manual?.map((r) => ({
      account: r.account,
      accountName: r.accountName,
      costCenter: (r.costCenterId && centreById.get(r.costCenterId)) || null,
      debit: r.debit,
      credit: r.credit,
    })),
    source: report.source,
    date,
    created: isoDay(new Date()),
    attestation: { name: attestation.name, studentId: attestation.studentId },
    lines: report.lines.map((l) => ({
      kind: l.kind,
      unitName: l.resultUnit ? (l.resultUnit.income?.properName ?? l.resultUnit.name) : null,
      name: l.name,
      variant: l.variant,
      account: l.account,
      accountName: l.accountName,
      costCenter: l.costCenter,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discount: l.discount,
      total: l.total,
    })),
  });

  try {
    return { ok: true, bytes: await renderIncomePdf(data), filename };
  } catch (e) {
    console.error(`[income] rendering report ${reportId} failed`, e);
    return {
      ok: false,
      reason: "renderFailed",
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Draw the document and store it, at booking. Always drawn anew: one left by a booking that failed may say what the lines
 * said then. The key derives from the report id, so it replaces that one. `attestation` is the booker.
 * `read` is the version of the report the booking was decided on. A day changed since, or being booked by somebody else,
 * is refused before anything is stored, so the document always says what the voucher does.
 */
export async function storeIncomeDocument(
  reportId: string,
  attestation: DocumentAttestation,
  read: Date,
): Promise<StoreResult> {
  const rendered = await renderIncomeDocument(reportId, attestation);
  if (!rendered.ok) return rendered;

  // Every change to the day moves its `updatedAt`, so one still at `read` was drawn from the same lines.
  const updatedAt = new Date(Math.max(Date.now(), read.getTime() + 1));
  const taken = await prisma.incomeReport.updateMany({
    where: { id: reportId, status: "DRAFT", updatedAt: read },
    data: { updatedAt },
  });
  if (taken.count === 0) return { ok: false, reason: "changedMeanwhile" };

  const key = incomeDocumentKey(reportId, rendered.filename);
  try {
    await putObject(key, Buffer.from(rendered.bytes), "application/pdf");
  } catch (e) {
    console.error(`[income] storing the document for report ${reportId} failed`, e);
    return { ok: false, reason: "storeFailed" };
  }

  return { ok: true, key, filename: rendered.filename, updatedAt };
}
