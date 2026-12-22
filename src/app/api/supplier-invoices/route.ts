// Triage makes a levfaktura of documents in the Inkorg (app/(app)/invoices/new), with the facts read off them. Either
// triage fördelar it there and then (signed where it may, the rest sent for attest, as an utlägg is sent in), or it is
// sent to a person to fördela, and waits ASSIGNED for them.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { deliverSoon, notify } from "@/lib/server/notify";
import { invoiceNotice } from "@/lib/email/content";
import { claimInvoiceReference, withReferenceRetry } from "@/lib/server/expense-reference";
import { planAllocation, type AllocationPlan } from "@/lib/server/invoice-allocation";
import { getPrefixes, resultUnitForCode } from "@/lib/server/result-units";
import { getInvoiceAssignees, invoiceViewerOf } from "@/lib/data/supplier-invoices";
import { documentCapabilities } from "@/lib/domain/supplier-invoice";
import { isoToDate, today } from "@/lib/domain/date";
import { fail, gate } from "@/lib/api/guard";
import { denyOutsideFiscalYear } from "@/lib/api/fiscal-year";
import { applied, commit } from "@/lib/api/stale-write";
import { parseBody } from "@/lib/api/parse";
import { CreateSupplierInvoice } from "@/lib/api/schemas/supplier-invoice";

// POST /api/supplier-invoices -> { id, status }
export async function POST(req: Request) {
  const g = await gate();
  if (!g.ok) return g.res;
  const actor = g.actor;

  const parsed = await parseBody(req, CreateSupplierInvoice);
  if (!parsed.ok) return parsed.res;
  const { documentIds, rows, assigneeId, amount, rounding, dueDate, invoiceDate, ...facts } =
    parsed.data;

  const viewer = await invoiceViewerOf(actor);
  if (!documentCapabilities(viewer).canAssign) return fail(403, "supplierInvoice.denied");

  const ids = [...new Set(documentIds)];
  const docs = await prisma.supplierInvoiceDocument.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      invoiceId: true,
      createdAt: true,
      uploadedById: true,
      inboundMail: { select: { id: true, senderId: true, receivedAt: true } },
    },
  });
  if (docs.length !== ids.length) return fail(404, "supplierInvoice.documentNotFound");
  if (docs.some((d) => d.invoiceId !== null)) return fail(409, "supplierInvoice.documentOnInvoice");
  // In the order picked: the first is the invoice, the rest its specification.
  const ordered = ids.map((id) => docs.find((d) => d.id === id)!);
  const first = ordered[0]!;

  const offYear = await denyOutsideFiscalYear(invoiceDate || today());
  if (offYear) return offYear;

  let plan: AllocationPlan | null = null;
  let unitId: string | null = null;
  let assignee: { id: string; name: string } | null = null;
  if (rows) {
    // Fördelad here: what it is for names it to every unit asked to sign.
    if (!facts.description?.trim()) return fail(422, "supplierInvoice.noDescription");
    const planning = await planAllocation({
      rows,
      total: amount,
      rounding: rounding || null,
      documentCount: ordered.length,
      viewer,
      actorId: actor.id,
    });
    if (!planning.ok) return planning.res;
    plan = planning.plan;
    // The unit of the first row answers for it, as the unit it was given to does.
    unitId = resultUnitForCode(plan.planned[0]!.code, await getPrefixes())?.resultUnitId ?? null;
  } else {
    // Somebody who can open the invoice once it is theirs.
    assignee = (await getInvoiceAssignees()).find((u) => u.id === assigneeId) ?? null;
    if (!assignee) return fail(422, "supplierInvoice.unknownAssignee");
  }

  const receivedAt = first.inboundMail?.receivedAt ?? first.createdAt;
  const receivedById = first.inboundMail ? first.inboundMail.senderId : first.uploadedById;
  const status = plan ? plan.status : "ASSIGNED";

  const result = await commit(() =>
    withReferenceRetry(() =>
      prisma.$transaction(async (tx) => {
        const now = new Date();
        const invoice = await tx.supplierInvoice.create({
          data: {
            reference: await claimInvoiceReference(tx),
            status,
            source: first.inboundMail ? "EMAIL" : "UPLOAD",
            receivedById,
            inboundMailId: first.inboundMail?.id ?? null,
            ...facts,
            amount,
            rounding: rounding || null,
            dueDate: isoToDate(dueDate),
            invoiceDate: invoiceDate ? isoToDate(invoiceDate) : null,
            resultUnitId: unitId,
            assigneeId: assignee?.id ?? null,
            assignedById: actor.id,
            assignedAt: now,
            events: {
              create: [
                { type: "RECEIVED", actorId: receivedById, createdAt: receivedAt },
                ...(assignee
                  ? [
                      {
                        type: "ASSIGNED" as const,
                        actorId: actor.id,
                        diff: { from: null, to: assignee.name },
                      },
                    ]
                  : []),
                ...(plan?.signed.length
                  ? [
                      {
                        type: "COST_CENTER_APPROVED" as const,
                        actorId: actor.id,
                        diff: { costCenters: plan.signed },
                      },
                    ]
                  : []),
                ...(plan?.status === "APPROVED"
                  ? [{ type: "APPROVED" as const, actorId: actor.id }]
                  : []),
              ],
            },
            ...(plan && {
              allocations: { createMany: { data: plan.planned.map((p) => p.data) } },
            }),
          },
          select: {
            id: true,
            reference: true,
            supplierName: true,
            invoiceNumber: true,
            amount: true,
            dueDate: true,
            description: true,
            allocations: { select: { costCenter: { select: { code: true, name: true } } } },
          },
        });
        // Still in the Inkorg is part of the condition: taken or deleted a moment ago, it is not this request's.
        for (const [position, d] of ordered.entries()) {
          applied(
            await tx.supplierInvoiceDocument.updateMany({
              where: { id: d.id, invoiceId: null },
              data: { invoiceId: invoice.id, position, returnedFrom: null, returnNote: null },
            }),
            "supplierInvoice.changedMeanwhile",
          );
        }
        if (assignee) {
          await notify(
            tx,
            "SUPPLIER_INVOICE_ASSIGNED",
            [assignee.id],
            invoiceNotice("assignedToYou", invoice, { actor: actor.name }),
            { exclude: [actor.id] },
          );
        } else if (plan?.attesters.length) {
          await notify(
            tx,
            "SUPPLIER_INVOICE_SUBMITTED",
            plan.attesters,
            invoiceNotice("submitted", invoice, { actor: actor.name, unit: "" }),
            { exclude: [actor.id] },
          );
        }
        return { id: invoice.id, status };
      }),
    ),
  );
  if (result instanceof NextResponse) return result;
  deliverSoon();
  return NextResponse.json(result, { status: 201 });
}
