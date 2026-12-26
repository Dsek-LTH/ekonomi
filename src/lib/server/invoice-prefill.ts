// Filling a levfaktura's fields from its document. Read when triage makes an invoice of it, or when the invoice's
// pages first need it, and kept on the document (SupplierInvoiceDocument.scan). Only into empty fields: what was
// read is recorded in `prefilled`, and a field typed over is taken off it. No page shows it. A PDF is read by its
// text layer. A scanned PDF (no text) and a photo go through our own OCR service (lib/server/receipt-ocr.ts),
// never anywhere else. The fields are found in the words by lib/domain/invoice-extract, measured on real invoices
// (docs/invoice-ocr.md).
import "server-only";

import {
  extractInvoice,
  FIELD_KEYS,
  type Extraction,
  type InvoiceTextFields,
} from "@/lib/domain/invoice-extract";
import { isoToDate } from "@/lib/domain/date";
import { SECTION } from "@/lib/domain/section";
import { markOfWords, type DocumentMark } from "@/lib/document-marks";
import { documentRows, ROWS_VERSION, type KeptRows } from "./document-rows";
import { isNormalisableImage, normaliseImage } from "./images";
import { pdfHasHiddenText, pdfRows, wordsOfRow, type DocWord, type PdfBox } from "./pdf-text";
import { ocrDocument, type OcrRead } from "./receipt-ocr";
import type { ReadStep } from "@/lib/receipt-read-steps";
import type { KnownSupplier } from "./supplier-register";

/**
 * What a document gave, as kept on it: the fields, and where each was printed (to mark it in the viewer). `v` is the
 * shape's version. A scan kept before it (fields only, and nothing from a scan or a photo) is read again.
 */
export interface InvoiceScan {
  v: 5;
  fields: InvoiceTextFields;
  where: Partial<Record<keyof InvoiceTextFields, DocumentMark>>;
  /** Its rows with their moms, for the fördelning. Left out of a scan kept before they were, or with nothing read. */
  rows?: KeptRows;
  /** The OCR service did not answer, so finding nothing says nothing about the document. Never kept. */
  unread?: true;
}

export const SCAN_VERSION = 5;

/** Names the section goes by on an invoice, folded: never the supplier's name or a reference. */
const OWN_NAMES = ["d-sektionen", "d-sek ", "datateknik", "dsek"];

/**
 * The fields a text layer must give, enough of, for it to be believed. A scanner's own OCR layer can be poor
 * ("goossnsso" for 9005577550): a PDF whose text gives fewer is read by our OCR too, and the surer reading kept.
 */
const CORE: (keyof InvoiceTextFields)[] = [
  "amount",
  "invoiceDate",
  "dueDate",
  "invoiceNumber",
  "bankgiro",
];
const CORE_ENOUGH = 3;

/** A PDF with fewer lines of text than this is taken for a scan, with a stray line at most, and read by the OCR. */
const MIN_TEXT_LINES = 3;

/**
 * A document's text: its lines top to bottom and page by page, where each is, and its words. `source` says whether
 * it is the PDF's own text or the OCR's. Empty when neither gives any.
 */
export interface DocumentText {
  source: "text" | "ocr" | "none";
  /** A text layer the scanner's OCR laid over a scan (pdfHasHiddenText), not the text the PDF was made from. */
  hidden?: boolean;
  lines: string[];
  boxes: (PdfBox | undefined)[];
  words: DocWord[];
  /** Not read, since the OCR service did not answer. */
  unread?: true;
}

const NONE: DocumentText = { source: "none", lines: [], boxes: [], words: [] };

/** A document's text, by its text layer or the OCR (`ocr`: by the OCR even when it has a text layer). */
export async function documentText(
  bytes: Uint8Array,
  mimeType: string,
  {
    ocr = false,
    onStep,
  }: {
    ocr?: boolean;
    /** Told each step as it is taken, for a reader waiting on it (api/receipt-rows). */
    onStep?: (step: ReadStep) => void;
  } = {},
): Promise<DocumentText> {
  if (mimeType === "application/pdf") {
    if (!ocr) onStep?.({ step: "textLayer" });
    const rows = ocr ? [] : await pdfRows(bytes);
    if (rows.length >= MIN_TEXT_LINES) {
      const words = rows.flatMap((r, i) => wordsOfRow(r.text, r.box, i));
      const hidden = await pdfHasHiddenText(bytes);
      onStep?.({ step: "textLayerFound", lines: rows.length, words: words.length, hidden });
      return {
        source: "text",
        hidden,
        lines: rows.map((r) => r.text),
        boxes: rows.map((r) => r.box),
        words,
      };
    }
    if (!ocr) onStep?.({ step: "textLayerNone", lines: rows.length });
    onStep?.({ step: "ocrSend", bytes: bytes.length });
    return ocrText(await ocrDocument(bytes, "application/pdf", onStep), onStep);
  }
  if (isNormalisableImage(mimeType)) {
    // As a receipt photo: HEIC to JPEG, turned upright, at most 3000 px (lib/server/images.ts).
    onStep?.({ step: "prepare" });
    let image: Buffer;
    try {
      const normalised = await normaliseImage(Buffer.from(bytes));
      image = normalised.full;
      onStep?.({ step: "prepared", bytes: image.length });
    } catch {
      onStep?.({ step: "ocrFailed", reason: "notImage" });
      return NONE;
    }
    onStep?.({ step: "ocrSend", bytes: image.length });
    return ocrText(await ocrDocument(image, "image/jpeg", onStep), onStep);
  }
  return NONE;
}

/** The OCR's read as a document's text, its end told to `onStep`. */
function ocrText(read: OcrRead, onStep?: (step: ReadStep) => void): DocumentText {
  if (!read.ok) {
    onStep?.({ step: "ocrFailed", reason: read.reason });
    return read.reason === "down" ? { ...NONE, unread: true } : NONE;
  }
  onStep?.({ step: "ocrDone", lines: read.lines.length, words: read.words.length });
  return { source: "ocr", ...read };
}

/** What a document gives: its fields and where each is printed. Nothing for a file that is neither a PDF nor an image. */
export async function readInvoiceDocument(
  bytes: Uint8Array,
  mimeType: string,
  onStep?: (step: ReadStep) => void,
): Promise<InvoiceScan> {
  onStep?.({
    step: "received",
    bytes: bytes.length,
    kind: mimeType === "application/pdf" ? "pdf" : "image",
  });
  const { text, x } = await readingOf(await documentText(bytes, mimeType, { onStep }), () => {
    onStep?.({ step: "secondReading" });
    return documentText(bytes, mimeType, { ocr: true, onStep });
  });
  const scan = scanOf(text, x);
  onStep?.({ step: "fieldsFound", fields: Object.keys(scan.fields).length, source: text.source });
  return scan;
}

/**
 * Which reading of a document to believe: its text, unless that is a scanner's text layer or one giving too few of
 * the fields every invoice has. Then the OCR's (`ocr`, asked for only then) is read too and the surer of the two kept.
 */
export async function readingOf(
  text: DocumentText,
  ocr: () => Promise<DocumentText>,
): Promise<{ text: DocumentText; x: Extraction }> {
  const first = extractionOf(text);
  if (text.source !== "text" || (!text.hidden && coreOf(first) >= CORE_ENOUGH))
    return { text, x: first };
  const other = await ocr();
  if (other.source !== "ocr") return { text, x: first };
  const second = extractionOf(other);
  return sureOf(second) > sureOf(first) ? { text: other, x: second } : { text, x: first };
}

export function extractionOf(text: DocumentText): Extraction {
  return extractInvoice(text.words, { ownOrgNo: SECTION.orgNo, ownNames: OWN_NAMES });
}

const coreOf = (x: Extraction) => CORE.filter((f) => x.fields[f] !== undefined).length;
const sureOf = (x: Extraction) => FIELD_KEYS.reduce((s, f) => s + (x.found[f]?.score ?? 0), 0);

/** The fields a document's text gives, and where each is printed: on the value's own words. */
export function scanOf(text: DocumentText, x: Extraction = extractionOf(text)): InvoiceScan {
  const where: InvoiceScan["where"] = {};
  for (const [key, found] of Object.entries(x.found)) {
    const mark = markOfWords(found.words, text.words);
    if (mark) where[key as keyof InvoiceTextFields] = mark;
  }
  return {
    v: SCAN_VERSION,
    fields: x.fields,
    where,
    ...(text.words.length > 0 && {
      rows: { v: ROWS_VERSION, list: documentRows(text.words, { invoice: true }) },
    }),
    ...(text.unread && { unread: true }),
  };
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
  rounding: "rounding",
  ourReference: "ourReference",
  yourReference: "yourReference",
} as const satisfies Record<Exclude<keyof InvoiceTextFields, "supplierName">, string>;

type Current = Partial<
  Record<(typeof COLUMNS)[keyof typeof COLUMNS] | "supplierName" | "fortnoxSupplierNumber", unknown>
> & {
  prefilled?: string[];
};

/**
 * The write that fills what `current` lacks from `fields`, to spread into a create or update, with
 * `prefilled` extended. Empty when there is nothing to fill. `supplier` is the register's match for the scan
 * (supplierMatcher); its name counts as read off the PDF, being only as right as the number it matched by.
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
  // The register's name, matched by a number read off the document, before the name as printed: it is the name the
  // supplier has in Fortnox. A supplier not in the register yet has only the printed one.
  const name = supplier?.name ?? fields.supplierName;
  if (name && current.supplierName == null) {
    data.supplierName = name;
    filled.push("supplierName");
  }
  if (supplier && current.fortnoxSupplierNumber == null)
    data.fortnoxSupplierNumber = supplier.number;
  if (Object.keys(data).length === 0) return {};
  return filled.length
    ? { ...data, prefilled: [...new Set([...(current.prefilled ?? []), ...filled])] }
    : data;
}
