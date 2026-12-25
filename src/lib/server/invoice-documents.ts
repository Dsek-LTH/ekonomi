// What a levfaktura's documents say, read by their text layer or our OCR.
import "server-only";

import { prisma } from "@/lib/server/db";
import { getObjectBuffer } from "@/lib/server/storage";
import { readInvoiceDocument, SCAN_VERSION, type InvoiceScan } from "@/lib/server/invoice-prefill";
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

/** What an invoice's documents say, read now for any not read before. The first document to say a thing is believed. Best effort. */
export async function readInvoiceScan(invoiceId: string): Promise<DocumentReading> {
  const docs = await prisma.supplierInvoiceDocument.findMany({
    where: { invoiceId },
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
        const scan = await readNow(d);
        if (scan.unread) {
          waiting.set(d.id, Date.now() + RETRY_AFTER_MS);
          return {};
        }
        await prisma.supplierInvoiceDocument.update({
          where: { id: d.id },
          data: keep(scan),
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
