// Filling a levfaktura's fields from its document. Read once, when its unit opens the fördelning, and kept on the
// document (SupplierInvoiceDocument.scan). Only into empty fields: what was read is recorded in `prefilled` so the
// page can mark it for the treasurer to check. A PDF is read by its text layer. A scanned PDF (no text) and a photo
// go through our own OCR service (lib/server/receipt-ocr.ts), never anywhere else.
import "server-only";

import { readInvoiceText, type InvoiceTextFields } from "@/lib/domain/invoice-text";
import { isoToDate } from "@/lib/domain/date";
import { SECTION } from "@/lib/domain/section";
import { markOf, narrowed, type DocumentMark } from "@/lib/document-marks";
import { normaliseImage } from "./images";
import { pdfRows, type PdfBox } from "./pdf-text";
import { ocrDocument } from "./receipt-ocr";
import type { KnownSupplier } from "./supplier-register";

/**
 * What a document gave, as kept on it: the fields, and where each was printed (to mark it in the viewer). `v` is the
 * shape's version. A scan kept before it (fields only, and nothing from a scan or a photo) is read again.
 */
export interface InvoiceScan {
  v: 2;
  fields: InvoiceTextFields;
  where: Partial<Record<keyof InvoiceTextFields, DocumentMark>>;
}

export const SCAN_VERSION = 2;

/** A PDF with fewer lines of text than this is taken for a scan, with a stray line at most, and read by the OCR. */
const MIN_TEXT_LINES = 3;

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

/** A document's text lines and where each is, by its text layer or the OCR. Empty when neither gives any. */
async function linesOf(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ lines: string[]; boxes: (PdfBox | undefined)[] }> {
  if (mimeType === "application/pdf") {
    const rows = await pdfRows(bytes);
    if (rows.length >= MIN_TEXT_LINES) {
      return { lines: rows.map((r) => r.text), boxes: rows.map((r) => r.box) };
    }
    const read = await ocrDocument(bytes, "application/pdf");
    return read.ok ? { lines: read.lines, boxes: read.boxes } : { lines: [], boxes: [] };
  }
  if (IMAGE_TYPES.has(mimeType)) {
    // As a receipt photo: HEIC to JPEG, turned upright, at most 3000 px (lib/server/images.ts).
    let image: Buffer;
    try {
      image = (await normaliseImage(Buffer.from(bytes))).full;
    } catch {
      return { lines: [], boxes: [] };
    }
    const read = await ocrDocument(image, "image/jpeg");
    return read.ok ? { lines: read.lines, boxes: read.boxes } : { lines: [], boxes: [] };
  }
  return { lines: [], boxes: [] };
}

/** What a document gives: its fields and where each is printed. Nothing for a file that is neither a PDF nor an image. */
export async function readInvoiceDocument(
  bytes: Uint8Array,
  mimeType: string,
): Promise<InvoiceScan> {
  const { lines, boxes } = await linesOf(bytes, mimeType);
  const { fields, at, from } = readInvoiceText(lines, { ownOrgNo: SECTION.orgNo });
  const where: InvoiceScan["where"] = {};
  for (const [key, rows] of Object.entries(at) as [keyof InvoiceTextFields, number[]][]) {
    // The label's line from the label on, not the columns printed before it on the same baseline.
    const start = from[key];
    const own = boxes.map((b, i) =>
      b && i === rows[0] && start !== undefined ? narrowed(b, [start, lines[i]!.length]) : b,
    );
    const mark = markOf(rows, own);
    if (mark) where[key] = mark;
  }
  return { v: SCAN_VERSION, fields, where };
}

/** The invoice columns a prefill can write, and what each is called in `prefilled`. */
const COLUMNS = {
  amount: "amount",
  dueDate: "dueDate",
  invoiceDate: "invoiceDate",
  invoiceNumber: "invoiceNumber",
  ocr: "ocr",
  bankgiro: "bankgiro",
  plusgiro: "plusgiro",
  supplierOrgNo: "supplierOrgNo",
  reference: "yourReference",
} as const satisfies Record<keyof InvoiceTextFields, string>;

type Current = Partial<
  Record<(typeof COLUMNS)[keyof typeof COLUMNS] | "supplierName" | "fortnoxSupplierNumber", unknown>
> & {
  prefilled?: string[];
};

/**
 * The write that fills what `current` lacks from `fields`, to spread into a create or update, with
 * `prefilled` extended. Empty when there is nothing to fill. `supplier` is the register's match for the scan
 * (supplierMatcher); the name counts as read off the PDF, being only as right as the number it matched by.
 */
export function prefillData(
  current: Current,
  fields: InvoiceTextFields,
  supplier?: KnownSupplier | null,
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  const filled: string[] = [];
  for (const [field, column] of Object.entries(COLUMNS) as [keyof InvoiceTextFields, string][]) {
    const value = fields[field];
    if (value === undefined || current[column as keyof Current] != null) continue;
    data[column] =
      field === "dueDate" || field === "invoiceDate" ? isoToDate(value as string) : value;
    filled.push(column);
  }
  if (supplier && current.supplierName == null) {
    data.supplierName = supplier.name;
    filled.push("supplierName");
  }
  if (supplier && current.fortnoxSupplierNumber == null)
    data.fortnoxSupplierNumber = supplier.number;
  if (Object.keys(data).length === 0) return {};
  return filled.length
    ? { ...data, prefilled: [...new Set([...(current.prefilled ?? []), ...filled])] }
    : data;
}
