// A Systembolaget receipt read into delivery lines, each matched to a product of the stock. Nothing is saved: the
// delivery sheet shows the lines for a person to check, and only booking the sheet writes. Read here, on our own
// server, and never sent anywhere else (docs/stock.md, "Receipts"). A PDF by its text layer, a photo through our own
// OCR service (lib/server/receipt-ocr.ts).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { gateStock } from "@/lib/api/stock-gate";
import { pdfRows, type PdfBox } from "@/lib/server/pdf-text";
import { markOf, type DocumentMark } from "@/lib/document-marks";
import { readReceiptPhoto, type ReceiptSource } from "@/lib/server/receipt-ocr";
import { matchLine, parseReceipt, type Match, type Receipt } from "@/lib/stock/receipt";
import type { ReadStep } from "@/lib/receipt-read-steps";

/** A receipt is a page or two, or one phone photo. Anything near this is not one. */
const MAX_BYTES = 15 * 1024 * 1024;

export interface ReadReceipt extends Receipt {
  /** One per line, in the same order. */
  matches: Match[];
  /** Where each line is printed on the receipt, in the same order, to mark it there. Null where it is not known. */
  boxes: (ReceiptMark | null)[];
  /** Where the lines among the products that were not read as one are (Receipt.missed), those it is known for. */
  missedBoxes: ReceiptMark[];
  /** Where the date is printed (Receipt.dateRow), or null where that is not known. */
  dateBox: ReceiptMark | null;
  source: ReceiptSource;
}

/** Where a receipt line is (lib/document-marks.ts). */
export type ReceiptMark = DocumentMark;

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
  const stockId = g.stock;

  // `?progress=1`: each step as a line of JSON while it is read (lib/receipt-read-steps.ts), then {"result": ...} or
  // {"error": code}, so the delivery sheet shows where it is. What a step tells is counts and sizes, never the lines.
  if (new URL(req.url).searchParams.get("progress") === "1") {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (body: unknown) =>
          controller.enqueue(encoder.encode(`${JSON.stringify(body)}\n`));
        try {
          const read = await readReceipt(bytes, stockId, (st) => send(st));
          if (read.ok) {
            send({ step: "done" } satisfies ReadStep);
            send({ result: read.body });
          } else send({ error: read.code });
        } catch (e) {
          console.warn(`[stock-receipt] failed: ${e instanceof Error ? e.name : "unknown"}`);
          send({ error: "failed" });
        }
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const read = await readReceipt(bytes, stockId);
  if (!read.ok) return fail(read.status, read.code);
  return NextResponse.json(read.body);
}

type Read = { ok: true; body: ReadReceipt } | { ok: false; status: number; code: string };

/** Read the receipt and match its lines to the stock's products, telling `onStep` how it goes. */
async function readReceipt(
  bytes: Buffer,
  stockId: string,
  onStep?: (step: ReadStep) => void,
): Promise<Read> {
  onStep?.({ step: "received", bytes: bytes.length, kind: PDF(bytes) ? "pdf" : "image" });
  // A PDF by its first bytes, not its claimed type. Anything else is tried as a photo.
  let receipt: Receipt;
  let source: ReceiptSource = "pdf";
  // Where each line of the text is, by its number in the text (ReceiptLine.rows).
  let at: (PdfBox | undefined)[] = [];
  if (PDF(bytes)) {
    onStep?.({ step: "textLayer" });
    const rows = await pdfRows(new Uint8Array(bytes));
    const words = rows.reduce((n, r) => n + r.text.split(/\s+/).filter(Boolean).length, 0);
    onStep?.({ step: "textLayerFound", lines: rows.length, words, hidden: false });
    receipt = parseReceipt(rows.map((r) => r.text).join("\n"));
    at = rows.map((r) => r.box);
  } else {
    const read = await readReceiptPhoto(bytes, onStep);
    if (!read.ok) {
      onStep?.({ step: "ocrFailed", reason: read.reason });
      if (read.reason === "notImage")
        return { ok: false, status: 415, code: "stock.receiptNotReadable" };
      return {
        ok: false,
        status: 503,
        code: read.reason === "off" ? "stock.receiptPhotoOff" : "stock.receiptOcrDown",
      };
    }
    receipt = read.receipt;
    at = read.boxes;
    source = "ocr";
  }

  onStep?.({ step: "products" });
  const products = await prisma.stockProduct.findMany({
    where: { stockId },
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
    dateBox: receipt.dateRow === undefined ? null : markOf([receipt.dateRow], at),
  };
  onStep?.({
    step: "productsMatched",
    lines: body.lines.length,
    matched: body.matches.filter((m) => m.productId).length,
  });
  return { ok: true, body };
}

const PDF = (bytes: Buffer) => bytes.subarray(0, 5).toString("latin1") === "%PDF-";
