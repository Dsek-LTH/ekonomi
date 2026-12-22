// The rows of a receipt (lib/domain/receipt-rows.ts), each with where it is printed, for the utlägg form to list and
// let rows be given to its cost centres. With them every date and amount printed, so the form marks where its own
// date and amount stand, and the receipt's own date and total as read (lib/domain/invoice-extract), to fill them in. Nothing is saved: the file is read and forgotten. Read here,
// on our own server, and never sent anywhere else: a PDF by its text layer, a photo or a scan through our own OCR
// service (lib/server/receipt-ocr.ts).
import { fail, gate } from "@/lib/api/guard";
import { documentText } from "@/lib/server/invoice-prefill";
import { markOfWords, type DocumentMark } from "@/lib/document-marks";
import { printedValues, receiptDate, receiptRows } from "@/lib/domain/receipt-rows";
import { extractReceipt } from "@/lib/domain/invoice-extract";
import { withVat } from "@/lib/domain/invoice-vat";
import type { ReadStep } from "@/lib/receipt-read-steps";

/** A receipt is a page or two, or one phone photo. */
const MAX_BYTES = 15 * 1024 * 1024;

export interface ReadReceiptRow {
  text: string;
  /** Öre, signed. On an invoice with its moms (lib/domain/invoice-vat.ts). */
  amount: number;
  /** As printed, öre, signed: on an invoice without its moms. Left out when the row has no moms put on it. */
  net?: number;
  /** The moms rate it got, in per cent. Null for a share of the invoice's moms by its amount. */
  rate?: number | null;
  mark: DocumentMark | null;
}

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

/** Today in Sweden, YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });

export async function POST(req: Request) {
  const g = await gate();
  if (!g.ok) return g.res;
  // An invoice's documents (?kind=invoice): its rows get their moms.
  const invoice = new URL(req.url).searchParams.get("kind") === "invoice";

  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BYTES + 1024 * 1024) {
    return fail(413, "receipt.tooLarge");
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(400, "request.expectedMultipart");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return fail(400, "request.noFile");
  if (file.size === 0 || file.size > MAX_BYTES) return fail(413, "receipt.tooLarge");

  const bytes = new Uint8Array(await file.arrayBuffer());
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
        step({ step: "rows" });
        const found = receiptRows(text.words);
        let rows: ReadReceiptRow[] = found.map((r) => ({
          text: r.text,
          amount: r.amount,
          mark: markOfWords(r.words, text.words),
        }));
        step({ step: "rowsFound", rows: rows.length, sum: rows.reduce((t, r) => t + r.amount, 0) });
        // An invoice prints its rows without moms, mostly: they get theirs, to be split in what is paid.
        if (invoice && rows.length > 0) {
          step({ step: "vat" });
          const vat = withVat(found, text.words);
          rows = rows.map((r, i) =>
            vat[i]!.amount === r.amount
              ? r
              : { ...r, amount: vat[i]!.amount, net: vat[i]!.net, rate: vat[i]!.rate },
          );
          step({ step: "vatAdded", vat: vat.reduce((t, v) => t + v.amount - v.net, 0) });
        }
        step({ step: "values" });
        const printed = printedValues(text.words);
        const marked = <T>(list: { words: number[]; value: string | number }[]) =>
          list.flatMap((p) => {
            const mark = markOfWords(p.words, text.words);
            return mark ? [{ value: p.value as T, mark }] : [];
          });
        // The receipt model (receipt-model.json): a receipt's date and total, weighed as receipts print them.
        const read = extractReceipt(text.words, today()).fields;
        const result: ReadReceipt = {
          rows,
          dates: marked<string>(printed.dates),
          amounts: marked<number>(printed.amounts),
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
