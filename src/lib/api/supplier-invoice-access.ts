// The first lines of every levfaktura route: find the invoice as the viewer may see it (404 outside scope, as in
// lib/data/supplier-invoices.ts) and work out what they may do.
import "server-only";

import type { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail, type Actor } from "@/lib/api/guard";
import { exportLock } from "@/lib/domain/export-claim";
import { canReviewOwnBooking } from "@/lib/domain/permissions";
import { bookedBy, reviewBlocker } from "@/lib/domain/review";
import { CLEARED } from "@/lib/server/export-claim";
import {
  invoiceFactsOf,
  invoiceScopeWhere,
  invoiceViewerOf,
  type InvoiceViewerCtx,
} from "@/lib/data/supplier-invoices";
import {
  documentCapabilities,
  invoiceCapabilities,
  type DocumentCapabilities,
  type ExportFacts,
  type InvoiceCapabilities,
} from "@/lib/domain/supplier-invoice";

const INCLUDE = {
  resultUnit: { select: { name: true } },
  allocations: {
    orderBy: [{ position: "asc" as const }, { id: "asc" as const }],
    include: { costCenter: { select: { code: true, name: true } } },
  },
  lines: { orderBy: [{ position: "asc" as const }, { id: "asc" as const }] },
  _count: { select: { documents: true } },
};

async function find(id: string, v: InvoiceViewerCtx) {
  return prisma.supplierInvoice.findFirst({
    where: { AND: [{ id }, invoiceScopeWhere(v)] },
    include: INCLUDE,
  });
}

export type LoadedInvoice = NonNullable<Awaited<ReturnType<typeof find>>>;

export type InvoiceAccess =
  | {
      ok: true;
      invoice: LoadedInvoice;
      viewer: InvoiceViewerCtx;
      /** Per allocation, in the invoice's order: whether this actor may sign it. */
      mayAttest: boolean[];
      can: InvoiceCapabilities;
    }
  | { ok: false; res: NextResponse };

export async function loadInvoiceFor(actor: Actor, id: string): Promise<InvoiceAccess> {
  const viewer = await invoiceViewerOf(actor);
  const invoice = await find(id, viewer);
  if (!invoice) return { ok: false, res: fail(404, "supplierInvoice.notFound") };
  const facts = invoiceFactsOf(viewer, invoice);
  return {
    ok: true,
    invoice,
    viewer,
    mayAttest: facts.allocations.map((a) => a.viewerMayAttest),
    can: invoiceCapabilities(viewer, facts),
  };
}

const DOCUMENT_SELECT = {
  id: true,
  invoiceId: true,
  objectKey: true,
  filename: true,
  createdAt: true,
  uploadedById: true,
  inboundMail: { select: { id: true, senderId: true, receivedAt: true, subject: true } },
} as const;

async function findDocument(id: string) {
  return prisma.supplierInvoiceDocument.findUnique({ where: { id }, select: DOCUMENT_SELECT });
}

export type LoadedDocument = NonNullable<Awaited<ReturnType<typeof findDocument>>>;

export type DocumentAccess =
  | { ok: true; doc: LoadedDocument; viewer: InvoiceViewerCtx; can: DocumentCapabilities }
  | { ok: false; res: NextResponse };

/** A document in the Inkorg as the viewer may see it. One already on an invoice is a 409; one the viewer may not see is a 404. */
export async function loadInboxDocumentFor(actor: Actor, id: string): Promise<DocumentAccess> {
  const [viewer, doc] = await Promise.all([invoiceViewerOf(actor), findDocument(id)]);
  const can = doc && documentCapabilities(viewer);
  if (!doc || !can?.canSee)
    return { ok: false, res: fail(404, "supplierInvoice.documentNotFound") };
  if (doc.invoiceId !== null)
    return { ok: false, res: fail(409, "supplierInvoice.documentOnInvoice") };
  return { ok: true, doc, viewer, can };
}

/** What the kontering and the export ask of an invoice as it was loaded. */
export function exportFactsOf(invoice: LoadedInvoice): ExportFacts {
  return {
    fortnoxSupplierNumber: invoice.fortnoxSupplierNumber,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    amount: invoice.amount,
    ocr: invoice.ocr,
    rounding: invoice.rounding,
    shares: invoice.allocations.length === 1 ? [null] : invoice.allocations.map((a) => a.amount),
    lines: invoice.lines,
  };
}

/** Refusal for a change the actor may not make: 409 when the invoice's state blocks it, 403 when it is the actor. */
export function refuseChange(invoice: { status: string }, stateAllows: boolean): NextResponse {
  return stateAllows
    ? fail(403, "supplierInvoice.denied")
    : fail(409, "supplierInvoice.notChangeableInStatus", {
        values: { status: { key: `common.invoiceStatus.${invoice.status}` } },
      });
}

type Lockable = Pick<LoadedInvoice, "exportClaimState" | "exportClaimedAt">;

/** Refusal while an export runs or has ended without a clear answer, or null when the invoice is free to change or send. */
export function exportLockRefusal(invoice: Lockable): NextResponse | null {
  const lock = exportLock(invoice.exportClaimState, invoice.exportClaimedAt, Date.now());
  if (lock === "free") return null;
  return fail(
    409,
    lock === "uncertain" ? "supplierInvoice.exportUncertain" : "supplierInvoice.exportInProgress",
  );
}

/**
 * The invoice as it was read, status and lock, as the condition of a write: an export that started since makes the
 * write miss. Written together with `CLEARED`, so an abandoned export that wakes up finds its lock gone and stops.
 */
export const asRead = (invoice: Lockable & Pick<LoadedInvoice, "id" | "status">) => ({
  id: invoice.id,
  status: invoice.status,
  exportClaimState: invoice.exportClaimState,
  exportClaimedAt: invoice.exportClaimedAt,
});

/** The two-person rule (lib/domain/review.ts), as for an utlägg: whoever konterade it does not send it. */
export async function ownBooking(actor: Actor, invoiceId: string): Promise<boolean> {
  if (canReviewOwnBooking(actor.capabilities)) return false;
  const events = await prisma.supplierInvoiceEvent.findMany({
    where: { invoiceId, type: { in: ["BOOKED", "EDITED"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { type: true, actorId: true },
  });
  return reviewBlocker({ exempt: false, viewerId: actor.id, bookedBy: bookedBy(events) }) !== null;
}

export { CLEARED };

/** Every active resultatansvarig for a unit by name (what User.resultUnits holds): who an assigned invoice's mail goes to. */
export async function unitOwnersOf(unitName: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { active: true, roles: { has: "RESULTATANSVARIG" }, resultUnits: { has: unitName } },
    select: { id: true },
  });
  return users.map((u) => u.id);
}
