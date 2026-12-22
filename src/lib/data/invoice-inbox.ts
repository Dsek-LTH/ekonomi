// Every document no invoice has yet: the Inkorg, which is triage's (and the admins', to look at). Not narrowed by
// räkenskapsår: a document has no date until one is read off it.
import "server-only";

import { prisma } from "@/lib/server/db";
import type { Prisma } from "@/lib/generated/prisma/client";
import { canTriageInvoices } from "@/lib/domain/permissions";
import { documentCapabilities, type DocumentCapabilities } from "@/lib/domain/supplier-invoice";
import type { Viewer } from "./expense-scope";
import { autoAssign } from "@/lib/domain/inbound-mail";
import type { InvoiceTextFields } from "@/lib/domain/invoice-extract";
import type { DocumentMark } from "@/lib/document-marks";
import { keptScan } from "@/lib/server/invoice-documents";
import { getPrefixes, resultUnitForCode } from "@/lib/server/result-units";
import { supplierMatcher } from "@/lib/server/supplier-register";

export interface InboxDocument {
  id: string;
  filename: string;
  mimeType: string;
  receivedAt: string; // ISO
  fromName: string | null;
  fromAddress: string | null;
  subject: string | null;
  note: string | null;
  /** Whether it came by mail, so there is a mail to read beside it. */
  mailed: boolean;
  /** For one sent back with its invoice: which unit, and why. */
  returned: { from: string | null; reason: string } | null;
  /** What the document says, read when triage made an invoice of it: suggestions, and where each is printed. Null until read. */
  scan: {
    fields: InvoiceTextFields;
    where: Partial<Record<keyof InvoiceTextFields, DocumentMark>>;
  } | null;
  /**
   * The unit to give it to, as a suggestion only: the one a cost centre code or unit name in the printed "Er
   * referens", or in the forwarder's note or subject, points at.
   */
  suggestedUnitId: string | null;
  /** Who it is from: the register's name when the scan's org.nr or giro matches a supplier, else the name printed. */
  supplier: string | null;
  /** The supplier's number in Fortnox's register, when the scan matches one. */
  supplierNumber: string | null;
  /** The member whose mail it came in, or who uploaded it. */
  senderId: string | null;
  can: DocumentCapabilities;
}

/** Whether the Inkorg is the viewer's page at all: triage and the admins. */
export const canSeeInvoiceInbox = (v: Pick<Viewer, "capabilities">): boolean =>
  documentCapabilities(v).canSee;

const SELECT = {
  id: true,
  filename: true,
  mimeType: true,
  createdAt: true,
  returnedFrom: true,
  returnNote: true,
  scan: true,
  scannedAt: true,
  uploadedById: true,
  uploadedBy: { select: { name: true } },
  inboundMail: {
    select: {
      fromName: true,
      fromAddress: true,
      subject: true,
      note: true,
      receivedAt: true,
      senderId: true,
    },
  },
} satisfies Prisma.SupplierInvoiceDocumentSelect;

/** What a unit suggestion can choose between. */
interface UnitCtx {
  units: { id: string; name: string }[];
  costCenters: { code: string; resultUnitId: string | null }[];
  match: Awaited<ReturnType<typeof supplierMatcher>>;
}

async function unitCtx(): Promise<UnitCtx> {
  const [units, centres, prefixes, match] = await Promise.all([
    prisma.resultUnit.findMany({ select: { id: true, name: true } }),
    prisma.costCenter.findMany({ where: { active: true }, select: { code: true } }),
    getPrefixes(),
    supplierMatcher(),
  ]);
  return {
    units,
    match,
    costCenters: centres.map((c) => ({
      code: c.code,
      resultUnitId: resultUnitForCode(c.code, prefixes)?.resultUnitId ?? null,
    })),
  };
}

function view(
  can: DocumentCapabilities,
  d: Prisma.SupplierInvoiceDocumentGetPayload<{ select: typeof SELECT }>,
  ctx: UnitCtx | null,
): InboxDocument {
  const scan = d.scannedAt ? keptScan(d.scan) : null;
  const text = [scan?.fields.ourReference, d.inboundMail?.note, d.inboundMail?.subject]
    .filter(Boolean)
    .join("\n");
  const known = scan ? (ctx?.match(scan.fields) ?? null) : null;
  const suggested =
    ctx && text
      ? autoAssign({ text, units: ctx.units, costCenters: ctx.costCenters, forwarderUnitIds: [] })
      : null;
  return {
    id: d.id,
    filename: d.filename,
    mimeType: d.mimeType,
    receivedAt: (d.inboundMail?.receivedAt ?? d.createdAt).toISOString(),
    fromName: d.inboundMail?.fromName ?? d.uploadedBy?.name ?? null,
    fromAddress: d.inboundMail?.fromAddress ?? null,
    subject: d.inboundMail?.subject ?? null,
    note: d.inboundMail?.note ?? null,
    mailed: d.inboundMail !== null,
    returned: d.returnNote ? { from: d.returnedFrom, reason: d.returnNote } : null,
    scan: scan ? { fields: scan.fields, where: scan.where } : null,
    suggestedUnitId: suggested?.resultUnitId ?? null,
    supplier: scan ? (known?.name ?? scan.fields.supplierName ?? null) : null,
    supplierNumber: known?.number ?? null,
    senderId: d.inboundMail ? d.inboundMail.senderId : d.uploadedById,
    can,
  };
}

export async function getInboxDocuments(viewer: Viewer): Promise<InboxDocument[]> {
  const can = documentCapabilities(viewer);
  if (!can.canSee) return [];
  const [docs, ctx] = await Promise.all([
    prisma.supplierInvoiceDocument.findMany({
      where: { invoiceId: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: SELECT,
    }),
    canTriageInvoices(viewer.capabilities) ? unitCtx() : null,
  ]);
  return docs.map((d) => view(can, d, ctx));
}

/** One document in the Inkorg, as the list has it, or null when it is not there (gone, or on an invoice). */
export async function getInboxDocument(viewer: Viewer, id: string): Promise<InboxDocument | null> {
  const can = documentCapabilities(viewer);
  if (!can.canSee) return null;
  const [d, ctx] = await Promise.all([
    prisma.supplierInvoiceDocument.findFirst({ where: { id, invoiceId: null }, select: SELECT }),
    canTriageInvoices(viewer.capabilities) ? unitCtx() : null,
  ]);
  return d ? view(can, d, ctx) : null;
}

/** Documents waiting for triage to give them to a unit. */
export async function countInboxDocuments(viewer: Viewer): Promise<number> {
  if (!canTriageInvoices(viewer.capabilities)) return 0;
  return prisma.supplierInvoiceDocument.count({ where: { invoiceId: null } });
}
