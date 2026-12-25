// One levfaktura: the treasurer's kontering, once every row is attested and until it is in Fortnox (canBook).
// The head fields and the lines are saved together on Spara. Marking it done is ./transition's `book`.
// DELETE takes it away for good, documents and files with it (canDelete).
import { prisma } from "@/lib/server/db";
import { deleteObjectBestEffort } from "@/lib/server/storage";
import { isoToDate } from "@/lib/domain/date";
import { fail, gate } from "@/lib/api/guard";
import { applied, commit } from "@/lib/api/stale-write";
import { denyOutsideFiscalYear } from "@/lib/api/fiscal-year";
import { parseBody } from "@/lib/api/parse";
import { PatchSupplierInvoice } from "@/lib/api/schemas/supplier-invoice";
import {
  asRead,
  CLEARED,
  exportLockRefusal,
  loadInvoiceFor,
  refuseChange,
} from "@/lib/api/supplier-invoice-access";
import { isInvoiceDeletable, isWithTreasury } from "@/lib/domain/supplier-invoice";
import { isoDate } from "@/lib/data/shared";

// The free-text columns, which are copied across as they arrive.
const TEXT_FIELDS = [
  "description",
  "supplierName",
  "supplierOrgNo",
  "invoiceNumber",
  "ocr",
  "bankgiro",
  "plusgiro",
  "yourReference",
  "ourReference",
  "fortnoxSupplierNumber",
] as const;

// How long after one edit the next still counts as the same sitting.
const EDIT_SITTING_MS = 15 * 60 * 1000;

// PATCH /api/supplier-invoices/:id
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, PatchSupplierInvoice);
  if (!parsed.ok) return parsed.res;
  const body = parsed.data;

  const access = await loadInvoiceFor(g.actor, id);
  if (!access.ok) return access.res;
  const { invoice, can } = access;
  if (!can.canBook) return refuseChange(invoice, isWithTreasury(invoice.status));
  // What Fortnox may already have been sent is not changed under it.
  const locked = exportLockRefusal(invoice);
  if (locked) return locked;

  // What changed, by field name, for the history (not the values).
  const changed: string[] = [];
  const data: Record<string, unknown> = {};

  for (const f of TEXT_FIELDS) {
    const v = body[f];
    if (v === undefined || v === invoice[f]) continue;
    data[f] = v;
    changed.push(f);
  }
  for (const f of ["invoiceDate", "dueDate"] as const) {
    const v = body[f];
    if (v === undefined || v === (isoDate(invoice[f]) || null)) continue;
    // The invoice's date decides its year, set in the one picked in the header. The due date may fall in the next.
    if (f === "invoiceDate") {
      const offYear = await denyOutsideFiscalYear(v);
      if (offYear) return offYear;
    }
    data[f] = isoToDate(v);
    changed.push(f);
  }
  if (body.amount !== undefined && body.amount !== invoice.amount) {
    data.amount = body.amount;
    changed.push("amount");
  }
  if (body.rounding !== undefined && (body.rounding || null) !== invoice.rounding) {
    data.rounding = body.rounding || null;
    changed.push("rounding");
  }

  // The lines, whole. Changed when they say anything other than what is saved.
  const saved = (
    await prisma.supplierInvoiceLine.findMany({
      where: { invoiceId: invoice.id },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: {
        account: true,
        costCenterCode: true,
        project: true,
        description: true,
        debit: true,
        credit: true,
      },
    })
  ).map((l) => JSON.stringify(l));
  const lines = body.lines?.map((l) => ({
    account: l.account,
    costCenterCode: l.costCenterCode ?? null,
    project: l.project ?? null,
    description: l.description ?? null,
    debit: l.debit,
    credit: l.credit,
  }));
  const linesChanged =
    lines !== undefined &&
    (lines.length !== saved.length || lines.some((l, i) => JSON.stringify(l) !== saved[i]));
  if (linesChanged) changed.push("lines");

  // Opened on a version that is no longer the invoice's: somebody else konterade meanwhile.
  if (body.expectedUpdatedAt && body.expectedUpdatedAt !== invoice.updatedAt.toISOString()) {
    return fail(409, "supplierInvoice.changedMeanwhile");
  }

  if (changed.length === 0) return new Response(null, { status: 204 });

  // A field typed over is the treasurer's now, not the PDF's.
  if (invoice.prefilled.some((f) => changed.includes(f))) {
    data.prefilled = invoice.prefilled.filter((f) => !changed.includes(f));
  }

  const result = await commit(() =>
    prisma.$transaction(async (tx) => {
      // Still in the state it was judged editable in; exported in another tab, it is not this request's to change.
      applied(
        await tx.supplierInvoice.updateMany({
          where: {
            ...asRead(invoice),
            ...(body.expectedUpdatedAt && { updatedAt: new Date(body.expectedUpdatedAt) }),
          },
          // Stamped even when only the lines changed, so the version moves with every save.
          data: { ...data, ...CLEARED, updatedAt: new Date() },
        }),
        "supplierInvoice.changedMeanwhile",
      );
      if (linesChanged) {
        await tx.supplierInvoiceLine.deleteMany({ where: { invoiceId: invoice.id } });
        await tx.supplierInvoiceLine.createMany({
          data: lines!.map((l, position) => ({ ...l, invoiceId: invoice.id, position })),
        });
      }
      // Several saves in one sitting are one line in the history.
      const last = await tx.supplierInvoiceEvent.findFirst({
        where: { invoiceId: invoice.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, type: true, actorId: true, createdAt: true, diff: true },
      });
      if (
        last?.type === "EDITED" &&
        last.actorId === g.actor.id &&
        Date.now() - last.createdAt.getTime() < EDIT_SITTING_MS
      ) {
        const before = (last.diff as { fields?: string[] } | null)?.fields ?? [];
        await tx.supplierInvoiceEvent.update({
          where: { id: last.id },
          data: { diff: { fields: [...new Set([...before, ...changed])] } },
        });
      } else {
        await tx.supplierInvoiceEvent.create({
          data: {
            invoiceId: invoice.id,
            type: "EDITED",
            actorId: g.actor.id,
            diff: { fields: changed },
          },
        });
      }
      return tx.supplierInvoice.findUniqueOrThrow({
        where: { id: invoice.id },
        select: { updatedAt: true },
      });
    }),
  );
  if (result instanceof Response) return result;
  // The new version, for a page that saves again before it reloads (a Spara whose transition failed).
  return Response.json({ updatedAt: result.updatedAt.toISOString() });
}

// DELETE /api/supplier-invoices/:id
// The documents go with it: left behind they would fall back into the Inkorg (onDelete: SetNull). The mail it came in
// stays, so the Gmail intake does not bring it in again.
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;

  const access = await loadInvoiceFor(g.actor, id);
  if (!access.ok) return access.res;
  const { invoice, can } = access;
  if (!can.canDelete) return refuseChange(invoice, isInvoiceDeletable(invoice.status));
  const locked = exportLockRefusal(invoice);
  if (locked) return locked;

  const result = await commit(() =>
    prisma.$transaction(async (tx) => {
      const documents = await tx.supplierInvoiceDocument.findMany({
        where: { invoiceId: invoice.id },
        select: { objectKey: true },
      });
      await tx.supplierInvoiceDocument.deleteMany({ where: { invoiceId: invoice.id } });
      // Still as it was judged deletable: sent to Fortnox in another tab a moment ago, it stays (and so do its
      // documents, as the whole transaction is undone).
      applied(
        await tx.supplierInvoice.deleteMany({
          where: asRead(invoice),
        }),
        "supplierInvoice.changedMeanwhile",
      );
      return documents;
    }),
  );
  if (result instanceof Response) return result;
  // After the rows are gone: a file left over costs only space, a row pointing at a missing file breaks a page.
  await Promise.all(result.map((d) => deleteObjectBestEffort(d.objectKey)));
  return new Response(null, { status: 204 });
}
