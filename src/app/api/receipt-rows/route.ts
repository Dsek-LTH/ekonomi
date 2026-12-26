// The rows of a receipt (lib/domain/receipt-rows.ts), each with where it is printed, for the utlägg form to list and
// let rows be given to its cost centres. With them every date and amount printed, so the form marks where its own
// date and amount stand, and the receipt's own date and total as read (lib/domain/invoice-extract), to fill them in. Nothing is saved: the file is read and forgotten. Read here,
// on our own server, and never sent anywhere else: a PDF by its text layer, a photo or a scan through our own OCR
// service (lib/server/receipt-ocr.ts).
import { readFormFile } from "@/lib/api/form-file";
import { fail, gate } from "@/lib/api/guard";
import { documentRows, type ReadReceiptRow } from "@/lib/server/document-rows";
import { documentText } from "@/lib/server/invoice-prefill";
import { markOfWords, type DocumentMark } from "@/lib/document-marks";
import { today } from "@/lib/domain/date";
import { printedValues, receiptDate, type PrintedValue } from "@/lib/domain/receipt-rows";
import { extractReceipt } from "@/lib/domain/invoice-extract";
import type { ReadStep } from "@/lib/receipt-read-steps";

/** A receipt is a page or two, or one phone photo. */
const MAX_BYTES = 15 * 1024 * 1024;

/** A date (YYYY-MM-DD) or an amount (öre, signed) printed on the receipt, and where. */
export interface ReadPrintedValue<T> {
  value: T;
  mark: DocumentMark;
}

export interface ReadReceipt {
  rows: ReadReceiptRow[];
  dates: ReadPrintedValue<string>[];
  amounts: ReadPrintedValue<number>[];
  /** The receipt's own date and total, as read. Either may be missing. */
  date: string | null;
  amount: number | null;
}

export async function POST(req: Request) {
  const g = await gate();
  if (!g.ok) return g.res;
  // An invoice's documents (?kind=invoice): its rows get their moms.
  const invoice = new URL(req.url).searchParams.get("kind") === "invoice";

  const upload = await readFormFile(req, {
    maxBytes: MAX_BYTES,
    tooLarge: () => fail(413, "receipt.tooLarge"),
  });
  if (!upload.ok) return upload.res;

  const bytes = new Uint8Array(await upload.file.arrayBuffer());
  // By its first bytes, not its claimed type: anything not a PDF is tried as a photo.
  const pdf = Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";

  // Each step as a line of JSON while the receipt is read (lib/receipt-read-steps.ts), then {"result": ...}: the
  // form shows the reader where it is. What a step tells is counts and sizes, never what the receipt says.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (body: unknown) =>
        controller.enqueue(encoder.encode(`${JSON.stringify(body)}\n`));
      const step = (s: ReadStep) => send(s);
      try {
        step({ step: "received", bytes: bytes.length, kind: pdf ? "pdf" : "image" });
        const text = await documentText(bytes, pdf ? "application/pdf" : "image/jpeg", {
          onStep: step,
        });
        step({
          step: "lines",
          lines: text.lines.length,
          pages: new Set(text.words.map((w) => w.page)).size,
        });
        const rows = documentRows(text.words, { invoice, onStep: step });
        step({ step: "values" });
        const printed = printedValues(text.words);
        const marked = <T extends string | number>(list: PrintedValue<T>[]) =>
          list.flatMap((p) => {
            const mark = markOfWords(p.words, text.words);
            return mark ? [{ value: p.value, mark }] : [];
          });
        // The receipt model (receipt-model.json): a receipt's date and total, weighed as receipts print them.
        const read = extractReceipt(text.words, today()).fields;
        const result: ReadReceipt = {
          rows,
          dates: marked(printed.dates),
          amounts: marked(printed.amounts),
          // The rule as a fallback for a date the model leaves empty.
          date: read.invoiceDate ?? receiptDate(text.words, printed.dates, null, today()),
          amount: read.amount ?? null,
        };
        step({
          step: "valuesFound",
          dates: result.dates.length,
          amounts: result.amounts.length,
          date: result.date,
          amount: result.amount,
        });
        step({ step: "done" });
        send({ result });
      } catch (e) {
        console.warn(`[receipt-rows] failed: ${e instanceof Error ? e.name : "unknown"}`);
        send({ error: "failed" });
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
