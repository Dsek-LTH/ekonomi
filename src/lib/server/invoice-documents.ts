// What a levfaktura's documents say, read by their text layer or our OCR.
import "server-only";

import { prisma } from "@/lib/server/db";
import { getObjectBuffer } from "@/lib/server/storage";
import { readInvoiceDocument, SCAN_VERSION, type InvoiceScan } from "@/lib/server/invoice-prefill";
import { ROWS_VERSION, type ReadReceiptRow } from "@/lib/server/document-rows";
import { supplierMatcher, type KnownSupplier } from "@/lib/server/supplier-register";
import type { InvoiceTextFields } from "@/lib/domain/invoice-extract";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { ReadStep } from "@/lib/receipt-read-steps";

/** A stored document, as reading it needs it. */
interface LooseDocument {
  id: string;
  objectKey: string;
  mimeType: string;
}

/** What an invoice's first document gave, and who that says it is from. */
export interface DocumentReading {
  fields: InvoiceTextFields;
  supplier: KnownSupplier | null;
}

/** A scan as kept on a document, or null when there is none of this shape (never read, or read before it). */
export function keptScan(stored: unknown): InvoiceScan | null {
  const s = stored as Partial<InvoiceScan> | null;
  return s && s.v === SCAN_VERSION && s.fields ? (s as InvoiceScan) : null;
}

/** The rows kept with a scan, or null when there are none of this version. */
export function keptRows(stored: unknown): ReadReceiptRow[] | null {
  const rows = keptScan(stored)?.rows;
  return rows?.v === ROWS_VERSION ? rows.list : null;
}

async function readNow(doc: LooseDocument, onStep?: (step: ReadStep) => void) {
  onStep?.({ step: "fetch" });
  const { bytes } = await getObjectBuffer(doc.objectKey);
  return readInvoiceDocument(bytes, doc.mimeType, onStep);
}

const keep = (scan: InvoiceScan) => ({
  scan: scan as unknown as Prisma.InputJsonValue,
  scannedAt: new Date(),
});

/**
 * Read a document in the Inkorg and keep what it says: when triage makes an invoice of it (/invoices/new), not as it
 * arrives. What gives nothing (the OCR service down, a file with no text) does not replace what was kept before.
 * `onStep` is told each step (api/.../scan).
 */
export async function scanDocumentNow(
  doc: LooseDocument,
  onStep?: (step: ReadStep) => void,
): Promise<void> {
  const scan = await readNow(doc, onStep);
  if (Object.keys(scan.fields).length === 0) return;
  await prisma.supplierInvoiceDocument.updateMany({ where: { id: doc.id }, data: keep(scan) });
}

/**
 * Documents the OCR could not be asked about, and when to try them again. The invoice's pages and its attest each read
 * what was not read before, and must not each wait for a service that is down (READ_TIMEOUT_MS in receipt-ocr.ts).
 */
const waiting = new Map<string, number>();
const RETRY_AFTER_MS = 5 * 60_000;

/** What a document says, as kept, else read now: one never read, or read before the scan kept where its fields are. */
async function fieldsOf(
  doc: LooseDocument & { scan: unknown; scannedAt: Date | null },
): Promise<InvoiceTextFields> {
  const kept = doc.scannedAt ? keptScan(doc.scan) : null;
  if (kept) return kept.fields;
  if ((waiting.get(doc.id) ?? 0) > Date.now()) return {};
  waiting.delete(doc.id);
  try {
    const scan = await readNow(doc);
    if (scan.unread) {
      waiting.set(doc.id, Date.now() + RETRY_AFTER_MS);
      return {};
    }
    await prisma.supplierInvoiceDocument.update({ where: { id: doc.id }, data: keep(scan) });
    return scan.fields;
  } catch (err) {
    console.warn("[supplier-invoices] could not read document", doc.id, err);
    return {};
  }
}

/**
 * What an invoice says, read now if it was not before. Only its first document is the invoice: what the rest
 * (a specification, a delivery note) say never fills in for it. Best effort.
 */
export async function readInvoiceScan(invoiceId: string): Promise<DocumentReading> {
  const doc = await prisma.supplierInvoiceDocument.findFirst({
    where: { invoiceId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, objectKey: true, mimeType: true, scan: true, scannedAt: true },
  });
  const fields = doc ? await fieldsOf(doc) : {};
  const match = await supplierMatcher();
  return { fields, supplier: match(fields) };
}
