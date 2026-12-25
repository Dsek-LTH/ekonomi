// Drive a levfaktura through its lifecycle, shaped like an utlägg's: every action is checked against invoiceCapabilities (who)
// and the status it was decided under (when), and every write restates that status, so simultaneous actors get a 409.
// The unit's fördelning is sent with its attest, and the rows the sender may sign are signed in the same write.
// Only a split onto another unit's cost centre waits in PENDING_APPROVAL.
// The invoice is made by triage (../../route.ts) or by the mail intake (lib/server/invoice-assign.ts). It waits ASSIGNED for this,
// unless triage fördelade it there and then.
// The treasury's kontering is saved whole at Spara (../route.ts PATCH) and marked done here (`book`). Export to Fortnox has its own route.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import type { TxClient } from "@/lib/server/tx";
import { deliverSoon, notify } from "@/lib/server/notify";
import { invoiceNotice } from "@/lib/email/content";
import {
  awaitsAllocation,
  duplicateBlocker,
  exportBlocker,
  isInvoiceReturnable,
  isWithTreasury,
} from "@/lib/domain/supplier-invoice";
import { isoToDate } from "@/lib/domain/date";
import { isoDate } from "@/lib/data/shared";
import { readInvoiceScan } from "@/lib/server/invoice-documents";
import { prefillData } from "@/lib/server/invoice-prefill";
import type { SupplierInvoiceEventType, SupplierInvoiceStatus } from "@/lib/domain/types";
import { fail, gate } from "@/lib/api/guard";
import { applied, commit } from "@/lib/api/stale-write";
import { parseBody } from "@/lib/api/parse";
import { TransitionSupplierInvoice } from "@/lib/api/schemas/supplier-invoice";
import { planAllocation } from "@/lib/server/invoice-allocation";
import { findInvoiceDuplicates } from "@/lib/server/supplier-invoice-duplicates";
import {
  asRead,
  CLEARED,
  exportFactsOf,
  exportLockRefusal,
  loadInvoiceFor,
  refuseChange,
  unitOwnersOf,
  type LoadedInvoice,
} from "@/lib/api/supplier-invoice-access";

const STALE = "supplierInvoice.changedMeanwhile";

/** Move the invoice from the status and export lock it was read with, or fail as stale. */
async function move(
  tx: TxClient,
  invoice: LoadedInvoice,
  to: SupplierInvoiceStatus,
  extra: Record<string, unknown> = {},
) {
  applied(
    await tx.supplierInvoice.updateMany({
      where: asRead(invoice),
      data: { status: to, ...CLEARED, ...extra },
    }),
    STALE,
  );
}

/** Take every signature off. A signature is on the kontering as it stood, and
 *  an invoice sent back is about to be konterad again. */
const clearSignatures = (tx: TxClient, invoiceId: string) =>
  tx.supplierInvoiceAllocation.updateMany({
    where: { invoiceId },
    data: { approvedById: null, approvedAt: null },
  });

// POST /api/supplier-invoices/:id/transition
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;
  const actor = g.actor;

  const parsed = await parseBody(req, TransitionSupplierInvoice);
  if (!parsed.ok) return parsed.res;
  const {
    action,
    comment,
    resultUnitId,
    rows,
    amount,
    rounding,
    dueDate,
    description,
    invoiceDate,
    invoiceNumber,
    ourReference,
    yourReference,
  } = parsed.data;

  const access = await loadInvoiceFor(actor, id);
  if (!access.ok) return access.res;
  const { invoice, can, mayAttest, viewer } = access;

  const locked = exportLockRefusal(invoice);
  if (locked) return locked;

  const event = (
    type: SupplierInvoiceEventType,
    extra: { comment?: string | null; diff?: object } = {},
  ) => ({
    invoiceId: invoice.id,
    type,
    actorId: actor.id,
    comment: extra.comment ?? null,
    ...(extra.diff && { diff: extra.diff }),
  });

  const about = (
    key: Parameters<typeof invoiceNotice>[0],
    values: Record<string, string | number> = {},
  ) =>
    invoiceNotice(
      key,
      invoice,
      { actor: actor.name, unit: invoice.resultUnit?.name ?? "", ...values },
      { author: actor.name, text: comment || null },
    );

  const done = (status: SupplierInvoiceStatus) => {
    deliverSoon();
    return NextResponse.json({ id: invoice.id, status });
  };

  // ── Give it to another unit instead ───────────────────────────────────────
  // Only while nothing on it is signed. It keeps where it was. Sending it back to the Inkorg is ../return.
  if (action === "assign") {
    if (!can.canMove) return refuseChange(invoice, isInvoiceReturnable(invoice.status));
    if (!resultUnitId) return fail(422, "supplierInvoice.noResultUnit");

    const unit = await prisma.resultUnit.findUnique({
      where: { id: resultUnitId },
      select: { id: true, name: true },
    });
    if (!unit) return fail(422, "supplierInvoice.unknownResultUnit");
    if (unit.id === invoice.resultUnitId && !invoice.assigneeId) return done(invoice.status);

    const owners = await unitOwnersOf(unit.name);
    const result = await commit(() =>
      prisma.$transaction(async (tx) => {
        await move(tx, invoice, invoice.status, {
          resultUnitId: unit.id,
          // Given to a unit, it is no longer the person's it was first sent to.
          assigneeId: null,
          assignedById: actor.id,
          assignedAt: new Date(),
        });
        await tx.supplierInvoiceEvent.create({
          data: event("ASSIGNED", {
            comment,
            diff: { from: invoice.resultUnit?.name ?? null, to: unit.name },
          }),
        });
        await notify(
          tx,
          "SUPPLIER_INVOICE_ASSIGNED",
          owners,
          about("assigned", { unit: unit.name }),
          {
            exclude: [actor.id],
          },
        );
      }),
    );
    if (result instanceof NextResponse) return result;
    return done(invoice.status);
  }

  // ── Fördela and attest ────────────────────────────────────────────────────
  if (action === "attest") {
    if (can.canAllocate) {
      if (!rows) return fail(422, "supplierInvoice.noAllocations");
      // The amount the split is made against and the due date, as the unit read them off the invoice. The treasury checks both again at the kontering.
      const total = amount ?? invoice.amount;
      if (total == null) return fail(422, "supplierInvoice.noAmount");
      const roundOff = rounding !== undefined ? rounding || null : invoice.rounding;
      const due = dueDate ?? (isoDate(invoice.dueDate) || null);
      if (!due) return fail(422, "supplierInvoice.noDueDate");
      // What it is for names it in every list and to every other unit asked to sign.
      const forWhat = description === undefined ? invoice.description : description;
      if (!forWhat?.trim()) return fail(422, "supplierInvoice.noDescription");
      const planning = await planAllocation({
        rows,
        total,
        rounding: roundOff,
        documentCount: invoice._count.documents,
        viewer,
        actorId: actor.id,
        kept: invoice.allocations.map((a) => a.costCenter.code),
      });
      if (!planning.ok) return planning.res;
      const { planned, signed, status: to, attesters } = planning.plan;

      // What the PDF says fills whatever the invoice lacks, for the treasury to check. Read before the transaction (slow), usually kept from the page.
      // What the unit typed is theirs.
      const reading = await readInvoiceScan(invoice.id);
      // The invoice facts the unit vouches for. Sent, they are its, no longer read and unchecked. Who is paid
      // (supplier, giro, OCR) stays the treasury's, filled from the scan for it to check at the kontering.
      const vouched = {
        ...(invoiceDate !== undefined && {
          invoiceDate: invoiceDate ? isoToDate(invoiceDate) : null,
        }),
        ...(invoiceNumber !== undefined && { invoiceNumber }),
        ...(ourReference !== undefined && { ourReference }),
        ...(yourReference !== undefined && { yourReference }),
      };
      const typed = {
        amount: total,
        rounding: roundOff,
        dueDate: isoToDate(due),
        ...(description !== undefined && { description }),
        ...vouched,
      };
      // What the unit sent stands, left empty too: the scan fills only what it was not asked.
      const sent = new Set([
        "amount",
        "dueDate",
        ...(rounding !== undefined ? ["rounding"] : []),
        ...Object.keys(vouched),
      ]);
      const filled = prefillData({ ...invoice, ...typed }, reading.fields, reading.supplier);
      for (const k of sent) delete filled[k];
      const prefilled = ((filled.prefilled as string[] | undefined) ?? invoice.prefilled).filter(
        (f) => !sent.has(f),
      );

      const result = await commit(() =>
        prisma.$transaction(async (tx) => {
          await move(tx, invoice, to, { ...filled, ...typed, prefilled });
          await tx.supplierInvoiceAllocation.deleteMany({
            where: { invoiceId: invoice.id },
          });
          // A kontering made from the split that is going goes with it.
          await tx.supplierInvoiceLine.deleteMany({ where: { invoiceId: invoice.id } });
          await tx.supplierInvoiceAllocation.createMany({
            data: planned.map((p) => ({ ...p.data, invoiceId: invoice.id })),
          });
          if (signed.length) {
            await tx.supplierInvoiceEvent.create({
              data: event("COST_CENTER_APPROVED", {
                comment,
                diff: { costCenters: signed },
              }),
            });
          }
          if (to === "APPROVED") await tx.supplierInvoiceEvent.create({ data: event("APPROVED") });
          if (attesters.length) {
            await notify(tx, "SUPPLIER_INVOICE_SUBMITTED", attesters, about("submitted"), {
              exclude: [actor.id],
            });
          }
        }),
      );
      if (result instanceof NextResponse) return result;
      return done(to);
    }

    if (!can.canAttest) {
      return refuseChange(
        invoice,
        awaitsAllocation(invoice.status) || invoice.status === "PENDING_APPROVAL",
      );
    }
    const mine = invoice.allocations.filter((a, i) => mayAttest[i] && !a.approvedById);
    const now = new Date();
    const result = await commit(() =>
      prisma.$transaction(async (tx) => {
        // Restates the status and holds the invoice's row, so two units signing their last shares take turns and the
        // second one counts the first one's signature.
        await move(tx, invoice, invoice.status);
        // Still unsigned is part of the condition, so another's signature is never written over.
        applied(
          await tx.supplierInvoiceAllocation.updateMany({
            where: { id: { in: mine.map((a) => a.id) }, approvedById: null },
            data: { approvedById: actor.id, approvedAt: now },
          }),
          "supplierInvoice.alreadyAttested",
        );
        await tx.supplierInvoiceEvent.create({
          data: event("COST_CENTER_APPROVED", {
            comment,
            diff: { costCenters: mine.map((a) => a.costCenter.code) },
          }),
        });
        const remaining = await tx.supplierInvoiceAllocation.count({
          where: { invoiceId: invoice.id, approvedById: null },
        });
        if (remaining > 0) return "PENDING_APPROVAL" as const;
        await move(tx, invoice, "APPROVED");
        await tx.supplierInvoiceEvent.create({ data: event("APPROVED") });
        return "APPROVED" as const;
      }),
    );
    if (result instanceof NextResponse) return result;
    return done(result);
  }

  // ── Take your own signature back ──────────────────────────────────────────
  if (action === "withdraw_attest") {
    if (!can.canWithdrawAttest) {
      return refuseChange(
        invoice,
        invoice.status === "PENDING_APPROVAL" || isWithTreasury(invoice.status),
      );
    }
    const mine = invoice.allocations.filter((a) => a.approvedById === actor.id);
    // With the last signature gone it is back to waiting for its kontering. Others' signatures stay.
    const othersSigned = invoice.allocations.some(
      (a) => a.approvedById && a.approvedById !== actor.id,
    );
    const to: SupplierInvoiceStatus = othersSigned ? "PENDING_APPROVAL" : "ASSIGNED";
    const result = await commit(() =>
      prisma.$transaction(async (tx) => {
        applied(
          await tx.supplierInvoiceAllocation.updateMany({
            where: { id: { in: mine.map((a) => a.id) }, approvedById: actor.id },
            data: { approvedById: null, approvedAt: null },
          }),
          STALE,
        );
        await move(tx, invoice, to);
        await tx.supplierInvoiceEvent.create({
          data: event("ATTEST_WITHDRAWN", { comment }),
        });
      }),
    );
    if (result instanceof NextResponse) return result;
    return done(to);
  }

  // ── Change the split ──────────────────────────────────────────────────────
  // The unit that proposed it, while others are still signing. Every signature comes off, its own too, since each was given to the split as it stood.
  if (action === "redistribute") {
    if (!can.canRedistribute) return refuseChange(invoice, invoice.status === "PENDING_APPROVAL");
    const result = await commit(() =>
      prisma.$transaction(async (tx) => {
        await move(tx, invoice, "ASSIGNED");
        await clearSignatures(tx, invoice.id);
        await tx.supplierInvoiceEvent.create({
          data: event("ATTEST_WITHDRAWN", { comment, diff: { all: true } }),
        });
      }),
    );
    if (result instanceof NextResponse) return result;
    return done("ASSIGNED");
  }

  // ── The treasury's kontering, done ────────────────────────────────────────
  // Saved fields are already as left. This says the kontering is finished, true only when enough is saved to send.
  // On a konterad invoice (Ändra kontering) it only checks.
  if (action === "book") {
    if (!can.canBook) return refuseChange(invoice, isWithTreasury(invoice.status));
    const blocker = exportBlocker(exportFactsOf(invoice));
    if (blocker) return fail(422, blocker);
    // The same supplier's invoice number already here or in Fortnox: a copy, which is deleted rather than konterad.
    const copy = duplicateBlocker(
      await findInvoiceDuplicates(
        invoice.id,
        invoice.fortnoxSupplierNumber!,
        invoice.invoiceNumber!,
      ),
    );
    if (copy) return fail(409, copy);
    if (invoice.status === "BOOKED") return done("BOOKED");
    const result = await commit(() =>
      prisma.$transaction(async (tx) => {
        await move(tx, invoice, "BOOKED");
        await tx.supplierInvoiceEvent.create({ data: event("BOOKED", { comment }) });
      }),
    );
    if (result instanceof NextResponse) return result;
    return done("BOOKED");
  }

  // ── Send it back ──────────────────────────────────────────────────────────
  // action === "request_changes"
  if (!can.canRequestChanges) {
    return refuseChange(
      invoice,
      invoice.status === "PENDING_APPROVAL" || isWithTreasury(invoice.status),
    );
  }
  if (!comment) return fail(422, "supplierInvoice.commentRequired");

  // The unit's people and the person it was sent to fördela.
  const owners = [
    ...(invoice.resultUnit ? await unitOwnersOf(invoice.resultUnit.name) : []),
    ...(invoice.assigneeId ? [invoice.assigneeId] : []),
  ];
  const result = await commit(() =>
    prisma.$transaction(async (tx) => {
      await move(tx, invoice, "CHANGES_REQUESTED");
      await clearSignatures(tx, invoice.id);
      await tx.supplierInvoiceEvent.create({ data: event("CHANGES_REQUESTED", { comment }) });
      await notify(tx, "SUPPLIER_INVOICE_ASSIGNED", owners, about("returned"), {
        exclude: [actor.id],
      });
    }),
  );
  if (result instanceof NextResponse) return result;
  return done("CHANGES_REQUESTED");
}
