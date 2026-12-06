// A Systembolaget receipt read into delivery lines, each matched to a product of the stock. Nothing is saved: the
// delivery sheet shows the lines for a person to check, and only booking the sheet writes. Read here, on our own
// server, and never sent anywhere else (docs/stock.md, "Receipts"). A PDF by its text layer, a photo through our own
// OCR service (lib/server/receipt-ocr.ts).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { gateStock } from "@/lib/api/stock-gate";
import { pdfLines } from "@/lib/server/pdf-text";
import { readPhotoText, visionOrRead, type ReceiptSource } from "@/lib/server/receipt-ocr";
import { matchLine, parseReceipt, type Match, type Receipt } from "@/lib/stock/receipt";

/** A receipt is a page or two, or one phone photo. Anything near this is not one. */
const MAX_BYTES = 15 * 1024 * 1024;

/**
 * While the vision model reads, a space this often. dsek's edge HAProxy (dumbo-m, ansible-scripts/haproxy_okd_setup)
 * drops a connection quiet for a minute, which cut off a reading that took two. JSON may start with white space, so
 * the client reads the answer as if nothing came before it.
 */
const KEEPALIVE_MS = 10_000;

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
  const isPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  // A photo's OCR first: it is quick, and its failures are the ones to answer with a status.
  const photo = isPdf ? null : await readPhotoText(bytes);
  if (photo && !photo.ok) {
    if (photo.reason === "notImage") return fail(415, "stock.receiptNotReadable");
    return fail(503, photo.reason === "off" ? "stock.receiptPhotoOff" : "stock.receiptOcrDown");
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
  const answer = (receipt: Receipt, source: ReceiptSource): ReadReceipt => ({
    ...receipt,
    source,
    matches: receipt.lines.map((l) => matchLine(l, matchable)),
  });

  // A PDF by its first bytes, not its claimed type. Anything else was tried as a photo.
  if (!photo) {
    return NextResponse.json(
      answer(parseReceipt((await pdfLines(new Uint8Array(bytes))).join("\n")), "pdf"),
    );
  }
  if (photo.read.balanced) return NextResponse.json(answer(photo.read, "ocr"));

  // The vision model takes most of a minute, sometimes more: the answer streams, a space at a time until it comes.
  const { image, read } = photo;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const beat = setInterval(() => controller.enqueue(encoder.encode(" ")), KEEPALIVE_MS);
      try {
        const { receipt, source } = await visionOrRead(image, read);
        controller.enqueue(encoder.encode(JSON.stringify(answer(receipt, source))));
      } catch {
        controller.enqueue(encoder.encode(JSON.stringify(answer(read, "ocr"))));
      } finally {
        clearInterval(beat);
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // no-transform: not compressed, since compression holds the spaces back until there is enough to send.
      "Cache-Control": "no-store, no-transform",
    },
  });
}
