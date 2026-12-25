// A document moving between the Inkorg and an invoice, and what it says (read by its text layer or our OCR). The document is claimed out of
// the Inkorg (still being there is part of the condition) and goes last among the invoice's documents.
import "server-only";

import { prisma } from "@/lib/server/db";
import { getObjectBuffer } from "@/lib/server/storage";
import { readInvoiceDocument, SCAN_VERSION, type InvoiceScan } from "@/lib/server/invoice-prefill";
import { supplierMatcher, type KnownSupplier } from "@/lib/server/supplier-register";
import type { InvoiceTextFields } from "@/lib/domain/invoice-extract";
import type { TxClient } from "@/lib/server/tx";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { ReadStep } from "@/lib/receipt-read-steps";

export class DocumentTaken extends Error {}

/** A document as it sits in the Inkorg, ready to move. */
export interface LooseDocument {
  id: string;
  objectKey: string;
  mimeType: string;
  scan: unknown;
  scannedAt: Date | null;
}

/** What an invoice's documents gave, and who that says it is from. */
export interface DocumentReading {
  fields: InvoiceTextFields;
  supplier: KnownSupplier | null;
}

/** A scan as kept on a document, or null when there is none of this shape (never read, or read before it). */
export function keptScan(stored: unknown): InvoiceScan | null {
  const s = stored as Partial<InvoiceScan> | null;
  return s && s.v === SCAN_VERSION && s.fields ? (s as InvoiceScan) : null;
}

/** What the document says, as kept on it, or read now. */
export async function scanOf(doc: LooseDocument): Promise<InvoiceScan> {
  const kept = doc.scannedAt ? keptScan(doc.scan) : null;
  if (kept) return kept;
  const { bytes } = await getObjectBuffer(doc.objectKey);
  return readInvoiceDocument(bytes, doc.mimeType);
}

/**
 * Read a document now and keep what it says: when triage makes an invoice of it (/invoices/new), not as it arrives.
 * A scan kept already, of the shape read today, is used as it is. One that gives nothing (the OCR service down, a
 * file with no text) is not kept, so it is read again next time. `onStep` is told each step (api/.../scan).
 */
export async function scanDocumentNow(
  doc: LooseDocument,
  onStep?: (step: ReadStep) => void,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<{ scan: InvoiceScan; kept: boolean }> {
  const kept = !fresh && doc.scannedAt ? keptScan(doc.scan) : null;
  if (kept) return { scan: kept, kept: true };
  onStep?.({ step: "fetch" });
  const { bytes } = await getObjectBuffer(doc.objectKey);
  const scan = await readInvoiceDocument(bytes, doc.mimeType, onStep);
  if (Object.keys(scan.fields).length > 0) {
    await prisma.supplierInvoiceDocument.updateMany({
      where: { id: doc.id },
      data: { scan: scan as unknown as Prisma.InputJsonValue, scannedAt: new Date() },
    });
  }
  return { scan, kept: false };
}

/**
 * Documents the OCR could not be asked about, and when to try them again. The invoice's pages and its attest each read
 * what was not read before, and must not each wait for a service that is down (READ_TIMEOUT_MS in receipt-ocr.ts).
 */
const waiting = new Map<string, number>();
const RETRY_AFTER_MS = 5 * 60_000;

/** What an invoice's documents say, read now for any not read before. The first document to say a thing is believed. Best effort. */
export const readInvoiceScan = (invoiceId: string) => readScan({ invoiceId });

async function readScan(where: { invoiceId: string }): Promise<DocumentReading> {
  const docs = await prisma.supplierInvoiceDocument.findMany({
    where,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, objectKey: true, mimeType: true, scan: true, scannedAt: true },
  });
  // Read now: one never read, and one read before the scan kept where its fields are (and before photos and scanned
  // PDFs were read at all), so it gets both.
  const scans = await Promise.all(
    docs.map(async (d): Promise<InvoiceTextFields> => {
      const kept = d.scannedAt ? keptScan(d.scan) : null;
      if (kept) return kept.fields;
      if ((waiting.get(d.id) ?? 0) > Date.now()) return {};
      waiting.delete(d.id);
      try {
        const scan = await scanOf({ ...d, scannedAt: null });
        if (scan.unread) {
          waiting.set(d.id, Date.now() + RETRY_AFTER_MS);
          return {};
        }
        await prisma.supplierInvoiceDocument.update({
          where: { id: d.id },
          data: { scan: scan as unknown as Prisma.InputJsonValue, scannedAt: new Date() },
        });
        return scan.fields;
      } catch (err) {
        console.warn("[supplier-invoices] could not read document", d.id, err);
        return {};
      }
    }),
  );
  const fields: InvoiceTextFields = {};
  for (const scan of scans) {
    for (const [k, v] of Object.entries(scan) as [keyof InvoiceTextFields, never][]) {
      if (v !== undefined && fields[k] === undefined) fields[k] = v;
    }
  }
  const match = await supplierMatcher();
  return { fields, supplier: match(fields) };
}

/** Put a document from the Inkorg on an invoice. Throws DocumentTaken when it is no longer in the Inkorg (caller answers 409). */
export async function attachDocument(
  tx: TxClient,
  doc: { id: string },
  invoice: { id: string },
): Promise<void> {
  const last = await tx.supplierInvoiceDocument.aggregate({
    where: { invoiceId: invoice.id },
    _max: { position: true },
  });
  const { count } = await tx.supplierInvoiceDocument.updateMany({
    where: { id: doc.id, invoiceId: null },
    data: {
      invoiceId: invoice.id,
      position: (last._max.position ?? -1) + 1,
      returnedFrom: null,
      returnNote: null,
    },
  });
  if (count === 0) throw new DocumentTaken();
}
