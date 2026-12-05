// A Systembolaget receipt read into delivery lines, each matched to a product of the stock. Nothing is saved: the
// delivery sheet shows the lines for a person to check, and only booking the sheet writes. Read here, on our own
// server, and never sent anywhere else (docs/stock.md, "Receipts"). A PDF by its text layer, a photo through our own
// OCR service (lib/server/receipt-ocr.ts).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { gateStock } from "@/lib/api/stock-gate";
import { pdfLines } from "@/lib/server/pdf-text";
import { readReceiptPhoto, type ReceiptSource } from "@/lib/server/receipt-ocr";
import { matchLine, parseReceipt, type Match, type Receipt } from "@/lib/stock/receipt";

/** A receipt is a page or two, or one phone photo. Anything near this is not one. */
const MAX_BYTES = 15 * 1024 * 1024;

export interface ReadReceipt extends Receipt {
  /** One per line, in the same order. */
  matches: Match[];
  source: ReceiptSource;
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
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") {
    receipt = parseReceipt((await pdfLines(new Uint8Array(bytes))).join("\n"));
  } else {
    const read = await readReceiptPhoto(bytes);
    if (!read.ok) {
      if (read.reason === "notImage") return fail(415, "stock.receiptNotReadable");
      return fail(503, read.reason === "off" ? "stock.receiptPhotoOff" : "stock.receiptOcrDown");
    }
    receipt = read.receipt;
    source = read.source;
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
  };
  return NextResponse.json(body);
}
