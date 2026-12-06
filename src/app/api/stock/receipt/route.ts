// A Systembolaget receipt read into delivery lines, each matched to a product of the stock. Nothing is saved: the
// delivery sheet shows the lines for a person to check, and only booking the sheet writes. Read here, on our own
// server, and never sent anywhere else (docs/stock.md, "Receipts"). A PDF by its text layer, a photo through our own
// OCR service (lib/server/receipt-ocr.ts).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { gateStock } from "@/lib/api/stock-gate";
import { pdfRows, type PdfBox } from "@/lib/server/pdf-text";
import { readReceiptPhoto, type ReceiptSource } from "@/lib/server/receipt-ocr";
import { matchLine, parseReceipt, type Match, type Receipt } from "@/lib/stock/receipt";

/** A receipt is a page or two, or one phone photo. Anything near this is not one. */
const MAX_BYTES = 15 * 1024 * 1024;

export interface ReadReceipt extends Receipt {
  /** One per line, in the same order. */
  matches: Match[];
  /** Where each line is printed on the receipt, in the same order, to mark it there. Null where it is not known. */
  boxes: (ReceiptMark | null)[];
  /** Where the lines among the products that were not read as one are (Receipt.missed), those it is known for. */
  missedBoxes: ReceiptMark[];
  source: ReceiptSource;
}

/** One printed line's outline: the top and bottom edges of its words, left to right, as shares of the page. */
export interface MarkRow {
  top: [number, number][];
  bottom: [number, number][];
}

/** Where a receipt line is: the box around it, and the outline of each of its printed lines, top to bottom. */
export interface ReceiptMark {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  rows: MarkRow[];
}

/** A printed line's outline, or its box's when it has none (a PDF's lines are straight). */
function rowOf(b: PdfBox): MarkRow {
  return (
    b.outline ?? {
      top: [
        [b.x0, b.y0],
        [b.x1, b.y0],
      ],
      bottom: [
        [b.x0, b.y1],
        [b.x1, b.y1],
      ],
    }
  );
}

/** The mark for a line's rows of text, on the page its first row is on. */
function markOf(rows: number[], at: (PdfBox | undefined)[]): ReceiptMark | null {
  const found = rows.flatMap((r) => (at[r] ? [at[r]] : []));
  const page = found[0]?.page;
  const same = found.filter((b) => b.page === page);
  if (same.length === 0) return null;
  return {
    page: page!,
    x0: Math.min(...same.map((b) => b.x0)),
    y0: Math.min(...same.map((b) => b.y0)),
    x1: Math.max(...same.map((b) => b.x1)),
    y1: Math.max(...same.map((b) => b.y1)),
    rows: same.map(rowOf),
  };
}

export async function POST(req: Request) {
  const g = await gateStock(new URL(req.url).searchParams.get("stock"), "manage");
  if (!g.ok) return g.res;

  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BYTES + 1024 * 1024) {
    return fail(413, "stock.receiptTooLarge");
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(400, "request.expectedMultipart");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return fail(400, "request.noFile");
  if (file.size === 0 || file.size > MAX_BYTES) return fail(413, "stock.receiptTooLarge");

  const bytes = Buffer.from(await file.arrayBuffer());
  // A PDF by its first bytes, not its claimed type. Anything else is tried as a photo.
  let receipt: Receipt;
  let source: ReceiptSource = "pdf";
  // Where each line of the text is, by its number in the text (ReceiptLine.rows).
  let at: (PdfBox | undefined)[] = [];
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") {
    const rows = await pdfRows(new Uint8Array(bytes));
    receipt = parseReceipt(rows.map((r) => r.text).join("\n"));
    at = rows.map((r) => r.box);
  } else {
    const read = await readReceiptPhoto(bytes);
    if (!read.ok) {
      if (read.reason === "notImage") return fail(415, "stock.receiptNotReadable");
      return fail(503, read.reason === "off" ? "stock.receiptPhotoOff" : "stock.receiptOcrDown");
    }
    receipt = read.receipt;
    at = read.boxes;
    source = "ocr";
  }

  const products = await prisma.stockProduct.findMany({
    where: { stockId: g.stock },
    select: {
      id: true,
      name: true,
      abv: true,
      volumeMl: true,
      systembolagetId: true,
      receiptNames: true,
    },
  });
  const matchable = products.map((p) => ({
    id: p.id,
    name: p.name,
    abv: p.abv == null ? undefined : Number(p.abv),
    volumeMl: p.volumeMl ?? undefined,
    systembolagetId: p.systembolagetId ?? undefined,
    receiptNames: p.receiptNames,
  }));
  const body: ReadReceipt = {
    ...receipt,
    source,
    matches: receipt.lines.map((l) => matchLine(l, matchable)),
    boxes: receipt.lines.map((l) => markOf(l.rows, at)),
    missedBoxes: receipt.missed.flatMap((r) => markOf([r], at) ?? []),
  };
  return NextResponse.json(body);
}
