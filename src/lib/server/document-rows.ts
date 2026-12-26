// The rows of a receipt or an invoice, ready for a form to list: each with where it is printed, and an invoice's with
// their moms. For a file sent to be read (api/receipt-rows) and for a levfaktura's document, whose rows are kept with
// its scan (lib/server/invoice-prefill.ts), so splitting the invoice does not read it a second time.
import "server-only";

import { markOfWords, type DocumentMark } from "@/lib/document-marks";
import { withVat } from "@/lib/domain/invoice-vat";
import { receiptRows } from "@/lib/domain/receipt-rows";
import type { ReadStep } from "@/lib/receipt-read-steps";
import type { DocWord } from "./pdf-text";

export interface ReadReceiptRow {
  text: string;
  /** Öre, signed. On an invoice with its moms (lib/domain/invoice-vat.ts). */
  amount: number;
  /** As printed, öre, signed: on an invoice without its moms. Left out when the row has no moms put on it. */
  net?: number;
  /** The moms rate it got, in per cent. */
  rate?: number | null;
  /** Why that rate is not certain (lib/domain/invoice-vat.ts). Left out when it is. */
  guess?: "tie" | "sum";
  mark: DocumentMark | null;
}

/** Rows as kept with a scan. Raise ROWS_VERSION when the rows or their moms are read better: older ones are read anew. */
export interface KeptRows {
  v: number;
  list: ReadReceiptRow[];
}

export const ROWS_VERSION = 3;

export function documentRows(
  words: DocWord[],
  { invoice, onStep }: { invoice: boolean; onStep?: (step: ReadStep) => void },
): ReadReceiptRow[] {
  onStep?.({ step: "rows" });
  const found = receiptRows(words);
  const rows: ReadReceiptRow[] = found.map((r) => ({
    text: r.text,
    amount: r.amount,
    mark: markOfWords(r.words, words),
  }));
  onStep?.({ step: "rowsFound", rows: rows.length, sum: rows.reduce((t, r) => t + r.amount, 0) });
  // An invoice prints its rows without moms, mostly: they get theirs, to be split in what is paid.
  if (!invoice || rows.length === 0) return rows;
  onStep?.({ step: "vat" });
  const vat = withVat(found, words);
  onStep?.({ step: "vatAdded", vat: vat.reduce((t, v) => t + v.amount - v.net, 0) });
  return rows.map((r, i) =>
    // A row at 0 % says so. One with no rate and the sum it is printed with was left as it is.
    vat[i]!.amount === r.amount && vat[i]!.rate == null
      ? r
      : {
          ...r,
          amount: vat[i]!.amount,
          net: vat[i]!.net,
          rate: vat[i]!.rate,
          guess: vat[i]!.guess,
        },
  );
}
