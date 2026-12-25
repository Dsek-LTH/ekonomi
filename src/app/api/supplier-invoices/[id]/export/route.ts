// Send a konterad levfaktura to Fortnox: make the supplier invoice, unbooked, with the attest page and the invoice PDF attached.
// Made once, never twice (Fortnox has no delete for it): the export lock is taken first and a second press is refused while held.
// One the supplier already has in Fortnox under the same invoice number is not made again: ours is tied to it and takes over its fields and rows.
// Let go when the export is recorded or certainly made nothing; otherwise UNCERTAIN until somebody has looked in Fortnox (./release).
// The lock has an utlägg's time limits (lib/domain/export-claim.ts), so one whose process died does not hold the invoice for ever.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { getObjectBuffer } from "@/lib/server/storage";
import { mergeCoverAndReceipts, PdfMergeError } from "@/lib/server/pdf-merge";
import { invoiceCoverFacts, renderInvoiceCover } from "@/lib/server/invoice-cover";
import {
  FortnoxError,
  connectFileToSupplierInvoice,
  createSupplierInvoice,
  findSupplierInvoice,
  getSupplierInvoice,
  getServiceToken,
  getSupplier,
  uploadInboxFile,
  refusedByFortnox,
} from "@/lib/fortnox";
import { userToken } from "@/lib/fortnox/export";
import { supplierInvoiceRows } from "@/lib/fortnox/rows";
import { canBookkeep } from "@/lib/domain/permissions";
import { exportBlocker, ocrDigits, PAYABLE_ACCOUNT } from "@/lib/domain/supplier-invoice";
import { giroMismatch } from "@/lib/domain/payment-ref";
import { oreToSEK, sekToOre } from "@/lib/domain/money";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { applied } from "@/lib/api/stale-write";
import {
  asRead,
  CLEARED,
  exportFactsOf,
  exportLockRefusal,
  loadInvoiceFor,
  ownBooking,
  refuseChange,
} from "@/lib/api/supplier-invoice-access";
import { isoDate } from "@/lib/data/shared";

const ExportBody = z.object({
  /** The treasurer has seen the bankgiro warning and pays to the invoice's
   *  number anyway (a supplier who really did change bank). */
  confirmGiro: z.boolean().optional(),
});

// POST /api/supplier-invoices/:id/export
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate(canBookkeep, "auth.bookkeeperExport");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, ExportBody);
  if (!parsed.ok) return parsed.res;

  const access = await loadInvoiceFor(g.actor, id);
  if (!access.ok) return access.res;
  const { invoice } = access;
  if (invoice.status !== "BOOKED") return refuseChange(invoice, false);
  if (await ownBooking(g.actor, invoice.id)) return fail(403, "supplierInvoice.ownBooking");
  const locked = exportLockRefusal(invoice);
  if (locked) return locked;
  // Taken from what was read: a kontering saved since, or another export, makes the lock miss.
  const unchanged = { ...asRead(invoice), updatedAt: invoice.updatedAt };

  const blocker = exportBlocker(exportFactsOf(invoice));
  if (blocker) return fail(422, blocker);

  // The treasurer's own Fortnox login, before the lock so needing to log in leaves nothing to clean up.
  const auth = await userToken(g.actor.id);
  if (!auth.ok) return auth.res;
  const token = auth.token;

  // Pay where the register says, or know why not. The register is read as the organisation; only the writes are the treasurer's.
  let service: string;
  let supplier;
  try {
    service = await getServiceToken();
    supplier = await getSupplier(service, invoice.fortnoxSupplierNumber!);
  } catch (e) {
    if (e instanceof FortnoxError && e.status === 403)
      return fail(403, "fortnox.missingSupplierScope");
    if (e instanceof FortnoxError && e.status === 409) return fail(409, e.message);
    if (e instanceof FortnoxError && e.status === 404)
      return fail(422, "supplierInvoice.supplierGone");
    if (e instanceof FortnoxError) return fail(502, e.message);
    throw e;
  }

  // Already in Fortnox (made by hand, or by an earlier export): tie ours to it and take over
  // what Fortnox has, fields and rows, instead of making a second one. The bankgiro check is
  // skipped, since Fortnox pays from its own invoice.
  const link = async (givenNumber: string) => {
    let theirs;
    try {
      theirs = await getSupplierInvoice(service, givenNumber);
    } catch (e) {
      if (e instanceof FortnoxError) return fail(e.status === 403 ? 403 : 502, e.message);
      throw e;
    }
    const lines = theirs.rows.map((r, position) => ({
      invoiceId: invoice.id,
      position,
      account: r.account,
      costCenterCode: r.costCenter,
      project: r.project,
      description: r.text,
      debit: sekToOre(r.debit),
      credit: sekToOre(r.credit),
    }));

    const done = await prisma.$transaction(async (tx) => {
      const { count } = await tx.supplierInvoice.updateMany({
        where: unchanged,
        data: {
          invoiceNumber: theirs.invoiceNumber ?? invoice.invoiceNumber,
          invoiceDate: theirs.invoiceDate ? new Date(theirs.invoiceDate) : invoice.invoiceDate,
          dueDate: theirs.dueDate ? new Date(theirs.dueDate) : invoice.dueDate,
          amount: sekToOre(theirs.total),
          rounding: sekToOre(theirs.roundOff) || null,
          ocr: theirs.ocr,
          yourReference: theirs.yourReference,
          ourReference: theirs.ourReference,
          status: "EXPORTED",
          fortnoxGivenNumber: givenNumber,
          exportedAt: new Date(),
          exportedById: g.actor.id,
          ...CLEARED,
        },
      });
      if (count === 0) return false;
      await tx.supplierInvoiceLine.deleteMany({ where: { invoiceId: invoice.id } });
      await tx.supplierInvoiceLine.createMany({ data: lines });
      await tx.supplierInvoiceEvent.create({
        data: {
          invoiceId: invoice.id,
          type: "EXPORTED",
          actorId: g.actor.id,
          comment: givenNumber,
        },
      });
      return true;
    });
    if (!done) return fail(409, "supplierInvoice.exportInProgress");

    // The attest page onto the Fortnox invoice, best effort as for an export.
    let attachFailed: string | null = null;
    let documentsMissing = 0;
    try {
      const pdf = await uploadPdf();
      documentsMissing = pdf.missing;
      await connectFileToSupplierInvoice(token, pdf.fileId, givenNumber);
    } catch (e) {
      attachFailed = e instanceof Error ? e.message : String(e);
      console.error(
        `[supplier-invoices] ${invoice.id}: could not attach the PDF to ${givenNumber}`,
        e,
      );
    }
    return NextResponse.json({
      id: invoice.id,
      status: "EXPORTED",
      givenNumber,
      linked: true,
      attachFailed,
      documentsMissing,
    });
  };

  // Does the supplier already have this invoice number in Fortnox?
  let existing: string | null;
  try {
    existing = await findSupplierInvoice(service, supplier.number, invoice.invoiceNumber!);
  } catch (e) {
    if (e instanceof FortnoxError && e.status === 403)
      return fail(403, "fortnox.missingSupplierInvoiceScope");
    if (e instanceof FortnoxError) return fail(502, e.message);
    throw e;
  }
  // The attest page and the invoice's documents as one PDF in Fortnox's inbox: its File id, and how many documents could not
  // be put in it (locked with a password, damaged). Those are left out and said, to attach by hand, as for an utlägg.
  const uploadPdf = async () => {
    const cover = await renderInvoiceCover(
      await invoiceCoverFacts(invoice, {
        supplierName: supplier.name,
        exportedBy: g.actor.name,
      }),
    );
    const documents = await prisma.supplierInvoiceDocument.findMany({
      where: { invoiceId: invoice.id },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { objectKey: true, mimeType: true },
    });
    const files = await Promise.all(
      documents.map(async (d) => ({
        bytes: (await getObjectBuffer(d.objectKey)).bytes,
        mimeType: d.mimeType,
      })),
    );
    let bytes: Uint8Array = cover;
    let missing = files.length;
    try {
      const merged = await mergeCoverAndReceipts(cover, files);
      bytes = merged.bytes;
      missing = merged.failed;
    } catch (e) {
      if (!(e instanceof PdfMergeError)) throw e;
      console.error(`[supplier-invoices] ${invoice.id}: exporting without its documents`, e);
    }
    const name = `Leverantorsfaktura ${invoice.invoiceNumber} ${supplier.name}`.replace(
      /[^\w .-]/g,
      "_",
    );
    const fileId = await uploadInboxFile(
      token,
      Buffer.from(bytes),
      `${name}.pdf`,
      "application/pdf",
      "inbox_s",
    );
    return { fileId, missing };
  };

  if (existing) return link(existing);

  const mismatch = giroMismatch(invoice, supplier);
  if (mismatch && !parsed.data.confirmGiro) {
    return fail(409, "supplierInvoice.giroMismatch", {
      values: {
        field: { key: `invoices.field.${mismatch.field}` },
        invoice: mismatch.invoice,
        register: mismatch.register ?? "-",
      },
      extra: { giroMismatch: true },
    });
  }

  // What each kontering line's cost centre is, so one Fortnox cannot take goes into the row
  // text instead (supplierInvoiceRows). Read before the lock, so nothing is held while it runs.
  const codes = [
    ...new Set(invoice.lines.map((l) => l.costCenterCode).filter((c): c is string => !!c)),
  ];
  const register = new Map(
    (
      await prisma.costCenter.findMany({
        where: { code: { in: codes } },
        select: { code: true, source: true, active: true },
      })
    ).map((c) => [c.code, c]),
  );

  // The lock.
  const claimedAt = new Date();
  const { count } = await prisma.supplierInvoice.updateMany({
    where: unchanged,
    data: {
      exportClaimedAt: claimedAt,
      exportClaimedById: g.actor.id,
      exportClaimState: "CLAIMED",
    },
  });
  if (count === 0) return fail(409, "supplierInvoice.exportInProgress");
  const ours = { id: invoice.id, exportClaimedAt: claimedAt };
  const release = () =>
    prisma.supplierInvoice.updateMany({
      where: ours,
      data: CLEARED,
    });

  let pdf: { fileId: string; missing: number };
  try {
    // Into Fortnox's inbox before the invoice is made, so a failure leaves nothing in the books.
    pdf = await uploadPdf();
  } catch (e) {
    await release();
    if (e instanceof FortnoxError && e.status === 403) {
      console.error(`[supplier-invoices] ${invoice.id}: inbox upload refused`, e.message);
      return fail(403, "fortnox.userInboxForbidden");
    }
    if (e instanceof FortnoxError)
      return fail(e.status && e.status < 500 ? e.status : 502, e.message);
    throw e;
  }

  // From here the supplier invoice may exist. A lock no longer ours means somebody else took over, and this one stops.
  const sent = await prisma.supplierInvoice.updateMany({
    where: { ...ours, exportClaimState: "CLAIMED" },
    data: { exportClaimState: "SENT" },
  });
  if (sent.count === 0) return fail(409, "supplierInvoice.changedMeanwhile");
  const markUncertain = () =>
    prisma.supplierInvoice.updateMany({ where: ours, data: { exportClaimState: "UNCERTAIN" } });
  let givenNumber: string;
  try {
    givenNumber = await createSupplierInvoice(token, {
      supplierNumber: supplier.number,
      invoiceNumber: invoice.invoiceNumber!,
      invoiceDate: isoDate(invoice.invoiceDate),
      dueDate: isoDate(invoice.dueDate),
      total: oreToSEK(invoice.amount),
      ocr: invoice.ocr && ocrDigits(invoice.ocr),
      yourReference: invoice.yourReference,
      ourReference: invoice.ourReference,
      payableAccount: PAYABLE_ACCOUNT,
      ...(invoice.rounding && { rounding: oreToSEK(invoice.rounding) }),
      // The kontering as the treasurer saved it. With the rounding, its
      // lines book exactly the amount to pay (exportBlocker). A cost centre
      // Fortnox cannot take goes into the row text (supplierInvoiceRows).
      rows: supplierInvoiceRows(invoice.lines, register),
    });
  } catch (e) {
    if (refusedByFortnox(e)) {
      await release();
      if (e.status === 403) {
        console.error(`[supplier-invoices] ${invoice.id}: create refused`, e.message);
        return fail(403, "fortnox.userSupplierInvoiceForbidden");
      }
      return fail(e.status, e.message);
    }
    await markUncertain();
    console.error(`[supplier-invoices] ${invoice.id}: export outcome unknown`, e);
    return fail(502, "supplierInvoice.exportUncertain");
  }

  try {
    await prisma.$transaction(async (tx) => {
      applied(
        await tx.supplierInvoice.updateMany({
          where: ours,
          data: {
            status: "EXPORTED",
            fortnoxGivenNumber: givenNumber,
            exportedAt: new Date(),
            exportedById: g.actor.id,
            ...CLEARED,
          },
        }),
      );
      await tx.supplierInvoiceEvent.create({
        data: {
          invoiceId: invoice.id,
          type: "EXPORTED",
          actorId: g.actor.id,
          comment: givenNumber,
        },
      });
    });
  } catch (e) {
    // It is in Fortnox and not recorded here. Uncertain, and the number is said so it can be entered by hand.
    console.error(`[supplier-invoices] ${invoice.id}: ${givenNumber} was made but not recorded`, e);
    await markUncertain();
    return fail(500, "supplierInvoice.exportUnrecorded", { values: { number: givenNumber } });
  }

  // Attaching is best effort: a failure means attaching by hand in Fortnox, not exporting again.
  let attachFailed: string | null = null;
  try {
    await connectFileToSupplierInvoice(token, pdf.fileId, givenNumber);
  } catch (e) {
    attachFailed = e instanceof Error ? e.message : String(e);
    console.error(
      `[supplier-invoices] ${invoice.id}: could not attach the PDF to ${givenNumber}`,
      e,
    );
  }

  return NextResponse.json({
    id: invoice.id,
    status: "EXPORTED",
    givenNumber,
    attachFailed,
    documentsMissing: pdf.missing,
  });
}
