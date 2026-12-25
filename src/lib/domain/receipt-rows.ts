// The rows of a shop's receipt: each bought thing with its price, read off the words of the receipt (the PDF's text
// layer or our OCR, lib/server/pdf-text.ts). The utlägg form shows them on the receipt to be picked, so the rows for
// one cost centre add up to its amount and the rest to another's (expenses/new).
//
// A row is a line that ends in a price with öre ("12,50", "1 250,00", "-5,00", with a VAT letter or "kr" after it
// at most), with something to read before it. The receipt's totals, its moms and how it was paid are no rows, nor is
// a line that labels its figure ("Delsumma: 2 392,79"): that is a summary. A web shop's page can hold several orders,
// so a total does not end the rows. A name printed on the line above its quantity and price ("Kaffe 500g" over
// "2 st x 49,90   99,80") is the row's too.
import { addDays } from "@/lib/domain/date";
import { fold, linesOf, type DocWord } from "@/lib/domain/invoice-extract/text";
import { readAmount, readDate } from "@/lib/domain/invoice-extract/values";

export interface ReceiptRow {
  /** The words of the row in the receipt's words, for its mark. */
  words: number[];
  /** What is bought, as printed (the line before its price). */
  text: string;
  /** Öre, signed: a discount is less than nothing. */
  amount: number;
}

/** Print after a price that is no part of it: a VAT code, the currency. */
const AFTER_PRICE = /^(kr|sek|:-|[a-f]|\*|\d{1,2}%|\d{1,2},\d{2}%)$/i;

/** What was paid in all, or part of it. */
const TOTAL =
  /^(summa|total|totalt|att betala|totalsumma|sum|belopp att betala|kortbelopp)\b|\b(totalbelopp|delsumma|subtotal|ordersumma|summa totalt|att betala)\b/;

/** "Totalt" with nothing but figures after it, whatever stands before: a scrap of a receipt lying beside this one is
 *  read onto its line ("KOPIA Totalt 650,00 2600,00 3250,00"). */
const TOTAL_AFTER_SCRAP = /\btotalt:?( (kr|sek|-?\d[\d.,]*))+$/;

/** The card slip's amount: "BELOPP SEK 30732,00". */
const SLIP_AMOUNT = /^belopp:?( (kr|sek|-?\d[\d.,]*(kr)?))+$/;

/** Lines with a price that are no row: tax and what it is reckoned on ("Momspl. belopp", "Momsbelopp"), change, the card,
 *  rounding. */
const NOT_A_ROW =
  /\b(moms\w*|varuvarde|betalningssatt|betalsatt|kreditkort|betalkort|bankkort|netto|brutto|exkl|inkl|varav|vaxel|kontant|kort|betalt|mottaget|erhallet|swish|visa|mastercard|maestro|amex|debit|kredit|avrundning|oresavrundning|oresutjamning|du har sparat|sparat|kop|kopbelopp|retur|underlag|betalat|erhallen|erhallit)\b/;

/** A line with no name of its own: a quantity and a unit price ("2 st x 49,90", "0,512 kg x 89,00/kg"). */
const QUANTITY_ONLY = /^[\d\s,.]*(st|x|\*|kg|g|l|\/kg|a)?[\d\s,.x*/kgst]*$/;

/** What stands before a unit price: a quantity and "à" ("3 st à" of "3 st à 675,00kr"). */
const BEFORE_UNIT_PRICE = /^\d+([.,]\d+)? ?(st|kg|g|l)?\.? ?(a|x|\*|@)$/;

export function receiptRows(words: readonly DocWord[]): ReceiptRow[] {
  const lines = linesOf(words);
  const rows: (ReceiptRow & { detailed: boolean })[] = [];
  let previous: { ws: number[]; priced: boolean } | null = null;
  let page = -1;
  for (const line of lines) {
    if (line.page !== page) {
      page = line.page;
      previous = null;
    }
    const ws = line.words;
    const text = ws.map((i) => words[i]!.text).join(" ");
    const folded = fold(text);

    // The price: the last words of the line, after anything that only follows a price.
    let end = ws.length;
    while (end > 0 && AFTER_PRICE.test(words[ws[end - 1]!]!.text)) end--;
    let price: { ore: number; from: number } | null = null;
    for (let n = Math.min(3, end); n >= 1; n--) {
      const a = readAmount(
        ws
          .slice(end - n, end)
          .map((i) => words[i]!.text)
          .join(" "),
      );
      if (a && !a.whole) {
        price = { ore: a.ore, from: end - n };
        break;
      }
    }

    // A total, the moms table or the payment: no row, and no name for the line under it either (the moms table's
    // figures stand on the line under its heading).
    if (
      TOTAL.test(folded) ||
      TOTAL_AFTER_SCRAP.test(folded) ||
      SLIP_AMOUNT.test(folded) ||
      NOT_A_ROW.test(folded)
    ) {
      previous = null;
      continue;
    }
    if (!price) {
      previous = { ws, priced: false };
      continue;
    }

    const name = ws.slice(0, price.from);
    const nameText = name.map((i) => words[i]!.text).join(" ");
    // A quantity and unit price under a row that has its price already ("Tofs  4797,00kr" over "39 st à 123,00kr"):
    // the row's detail, bought once.
    if (previous?.priced && BEFORE_UNIT_PRICE.test(fold(nameText))) continue;
    // "Rabatt:", "Belopp före rabatt:": a figure with its label, a summary of the rows. So is a line with more
    // figures beside a label ("Belopp före rabatt: 2 909,84  Rabatt: -17,05"), and a sentence is no thing bought.
    // A colon inside a word is part of a name ("S:t Eriks"). A long line with no quantity or unit price is a
    // sentence, while an invoice's row can be long with its article number, volume, quantity and unit price.
    const figures = name.filter((i) => readAmount(words[i]!.text)?.whole === false).length;
    const labelled = name.some((i) => /:$/.test(words[i]!.text));
    if (
      /:$/.test(nameText.trim()) ||
      (figures > 0 && labelled) ||
      name.length > 16 ||
      (name.length > 9 && figures === 0)
    ) {
      previous = { ws, priced: true };
      continue;
    }
    // The currency is no name: the moms table's "25% 24585,60kr 6146,40kr 30732,00kr" has none.
    const letters = fold(nameText)
      .replace(/(?<![a-z])(kr|sek)(?![a-z])/g, "")
      .replace(/[^a-z]/g, "");
    // A quantity under its name: the line above, if it has no price of its own, names the row.
    const above =
      previous && !previous.priced && (letters.length < 3 || QUANTITY_ONLY.test(fold(nameText)))
        ? previous.ws
        : [];
    const aboveText = above.map((i) => words[i]!.text).join(" ");
    const label = [aboveText, letters.length >= 3 ? nameText : ""].filter(Boolean).join(" ");
    if (fold(label).replace(/[^a-z]/g, "").length < 2) {
      previous = { ws, priced: true };
      continue;
    }
    rows.push({
      words: [...above, ...ws.slice(0, end)],
      text: label,
      amount: price.ore,
      detailed: figures > 0 || above.length > 0,
    });
    previous = { ws, priced: true };
  }
  return withoutSubtotals(rows);
}

/**
 * A group's sum printed under its rows ("Öl klass 3   3.721,20" under five beers) is no row of its own. It is a line
 * with a name and a price only (no quantity, no unit price) whose price is what the rows since the last such sum add
 * up to. Under one row it is only taken for a sum when that row has its quantity and unit price: two gift cards of
 * 300 kr on two lines are both bought.
 */
function withoutSubtotals(rows: (ReceiptRow & { detailed: boolean })[]): ReceiptRow[] {
  const out: ReceiptRow[] = [];
  let since = 0;
  let run = 0;
  let lastDetailed = false;
  for (const r of rows) {
    const { detailed, ...row } = r;
    if (!detailed && r.amount === since && (run >= 2 || (run === 1 && lastDetailed))) {
      since = 0;
      run = 0;
      continue;
    }
    out.push(row);
    since += r.amount;
    run++;
    lastDetailed = detailed;
  }
  return out;
}

/** A date or an amount as printed on a receipt, with its words. */
export interface PrintedValue<T extends string | number> {
  words: number[];
  /** A date's YYYY-MM-DD, or an amount's öre, signed. */
  value: T;
}

/**
 * Every date and every amount with öre printed on a receipt, for the form to mark where its date and amount stand
 * (the total is often printed twice, on the card slip too, and each is marked). Read per line, the longest reading
 * first, a word in one value at most. A time beside a date ("2026-12-20 14:32") is no part of it.
 */
export function printedValues(words: readonly DocWord[]): {
  dates: PrintedValue<string>[];
  amounts: PrintedValue<number>[];
} {
  const dates: PrintedValue<string>[] = [];
  const amounts: PrintedValue<number>[] = [];
  for (const line of linesOf(words)) {
    const ws = line.words;
    const used = new Set<number>();
    for (let n = Math.min(3, ws.length); n >= 1; n--) {
      for (let at = 0; at + n <= ws.length; at++) {
        const part = ws.slice(at, at + n);
        if (part.some((i) => used.has(i))) continue;
        const raw = part.map((i) => words[i]!.text).join(" ");
        const date = readDate(raw);
        if (date) {
          dates.push({ words: part, value: date });
          part.forEach((i) => used.add(i));
          continue;
        }
        const a = readAmount(raw);
        if (a && !a.whole) {
          amounts.push({ words: part, value: a.ore });
          part.forEach((i) => used.add(i));
        }
      }
    }
  }
  return { dates, amounts };
}

/** How far back a receipt's date may be: an utlägg is claimed within months, and the fiscal year is one. */
const OLDEST_DAYS = 400;

/**
 * The date a receipt was paid, from the dates printed on it. A shop's receipt seldom labels it ("2025-04-06 08:31"
 * under the till's number), so the invoice reader (`extracted`) misses it or takes another figure for a date. A
 * date beside a time, printed more than once, or the reader's own counts for it. One in the future, or older than
 * an utlägg can be, is no purchase date (a return-by date, an "org nr" read as a date). On a tie, the first printed.
 */
export function receiptDate(
  words: readonly DocWord[],
  dates: readonly PrintedValue<string>[],
  extracted: string | null | undefined,
  today: string,
): string | null {
  const oldest = addDays(today, -OLDEST_DAYS);
  const score = new Map<string, number>();
  for (const d of dates) {
    const value = d.value;
    if (value > today || value < oldest) continue;
    const line = words[d.words[0]!]!.line;
    const page = words[d.words[0]!]!.page;
    const timed = words.some(
      (w, i) =>
        w.line === line &&
        w.page === page &&
        !d.words.includes(i) &&
        /^\d{1,2}[:.]\d{2}\b/.test(w.text),
    );
    score.set(value, (score.get(value) ?? 0) + 1 + (timed ? 2 : 0));
  }
  if (extracted && score.has(extracted)) score.set(extracted, score.get(extracted)! + 2);
  let best: string | null = null;
  for (const [value, s] of score) if (best === null || s > score.get(best)!) best = value;
  return best;
}
