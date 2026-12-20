// A Systembolaget receipt read into lines, and each line matched to a product. Pure: the text comes from a PDF's text
// layer (a web order) or from our own OCR service (a photographed till receipt). Nothing here leaves the machine it
// runs on.
//
// Two layouts, both seen on real receipts:
//
//  A web order ("Försäljningskvitto", "Kvitto"): name, quantity, unit price and line sum on one line, and under it
//  what it comes in. A pant line follows where there is pant. No article numbers.
//
//      Schöfferhofer Weizen 5% brk 330          48     14,90     715,20
//      Burk (330 ml), Pant                                2,00      96,00
//
//  A till receipt: the name on one line and the article number, quantity and prices on the next, then a pant line.
//
//      Local Trop Hard Selt Org4,5% brk330
//      107035 24 * 20,90 501,60
//      + Pant 2.0 24 * 2,00 48,00

export interface ReceiptLine {
  /** As the receipt prints it, truncated by Systembolaget: "Hofbräu Mün Oktoberfest 6,3% 500 ml". */
  name: string;
  /** Systembolaget's article number. Only a till receipt prints it. */
  systembolagetId?: string;
  qty: number;
  /** Per unit, without pant, in öre. */
  priceOre: number;
  /** Per unit, in öre. 0 where the receipt has no pant line for it. */
  depositOre: number;
  /** As printed, without pant, in öre. Negative on a return. */
  sumOre: number;
  /** qty * price is the printed sum. False is a misread (or a misprint) for a person to check. */
  consistent: boolean;
  /** The lines of the text it was read from (numbered from 0, as the text has them), to mark it on the receipt. */
  rows: number[];
}

export interface Receipt {
  /** "sale" has lines to deliver, "return" lines going back, "none" is a receipt with no lines (an advance or a refund). */
  kind: "sale" | "return" | "none";
  /** The day the goods came: a web order's Leveransdatum, a till receipt's Datum. YYYY-MM-DD. */
  date?: string;
  /** The line of the text the date was read from (numbered from 0, as ReceiptLine.rows), to mark it on the receipt. */
  dateRow?: number;
  /** A web order's Beställningsnummer, "E20203273". */
  orderNumber?: string;
  lines: ReceiptLine[];
  /** The printed total, in öre. */
  totalOre?: number;
  /** Lines with their pant add up to the printed total. */
  balanced: boolean;
  /**
   * Lines of the text among the products (after the header, before the total) that have an amount but were not read
   * as a product or its pant: a product line the reader could not make out, for a person to add by hand.
   */
  missed: number[];
}

/**
 * An amount as Systembolaget prints it, "1 036,00" or "-2 163,00". OCR may put a space around the comma, or read it
 * as a point ("19.90"): the last two digits are always the öre.
 */
const AMOUNT = String.raw`-?\s?\d{1,3}(?:[ .]\d{3})*\s?[,.]\s?\d{2}`;

/** Öre from a printed amount: every digit, the last two the öre. */
export function oreOf(text: string): number {
  const negative = /^[-\u2212\u2013]/.test(text.trim());
  const ore = Number(text.replace(/\D/g, ""));
  return negative ? -ore : ore;
}

/**
 * Between a quantity and its price: "24 * 20,90". OCR reads the star as many things ("±", "+", "$", "x", "≠") or not
 * at all, so any one mark that is not a digit is taken. A quantity times a price that is not the sum is flagged
 * (ReceiptLine.consistent), so a lenient read is safe.
 */
const TIMES = String.raw`(?:\s*[^\d\s,.]\s*|\s+)`;

const WHOLE_AMOUNT = new RegExp(String.raw`^${AMOUNT}$`);

/**
 * A web order's line split into name, quantity, price and sum. Spaces both separate the columns and group thousands,
 * so "Fireball 33% 500   10   199,00   1 990,00" also reads as 500 at "10 199,00". Every split is tried and the one
 * where quantity times price is the sum wins; failing that, the one with the shortest price, for a person to check.
 */
function splitWebLine(
  row: string,
): { name: string; qty: number; price: number; sum: number } | null {
  const tokens = row.split(" ");
  const tries: { name: string; qty: number; price: number; sum: number }[] = [];
  for (let s = 1; s <= 3; s++) {
    const sumText = tokens.slice(-s).join(" ");
    if (!WHOLE_AMOUNT.test(sumText)) continue;
    for (let p = 1; p <= 3; p++) {
      const priceText = tokens.slice(-s - p, -s).join(" ");
      if (!WHOLE_AMOUNT.test(priceText)) continue;
      const qtyText = tokens[tokens.length - s - p - 1];
      if (!qtyText || !/^\d{1,5}$/.test(qtyText)) continue;
      const name = tokens.slice(0, tokens.length - s - p - 1).join(" ");
      if (!name) continue;
      tries.push({ name, qty: Number(qtyText), price: oreOf(priceText), sum: oreOf(sumText) });
    }
  }
  return tries.find((t) => Math.abs(t.qty * t.price) === Math.abs(t.sum)) ?? tries[0] ?? null;
}
/** "Burk (330 ml), Pant   2,00   96,00": the pant per unit and for the line. */
const WEB_PANT = new RegExp(String.raw`,\s*Pant\s+(${AMOUNT})\s+(${AMOUNT})$`);
/** A stray mark OCR finds at a till line's start or end, one character beside the figures. */
const STRAY_START = String.raw`(?:\S\s+)?`;
const STRAY_END = String.raw`(?:\s+[^\d\s])?`;
const TILL_LINE = new RegExp(
  String.raw`^${STRAY_START}(\d{5,8})\s+(\d{1,5})${TIMES}(${AMOUNT})\s+(${AMOUNT})${STRAY_END}$`,
);
/** One of it: no "qty *", the article number and the sum. */
const TILL_ONE = new RegExp(String.raw`^${STRAY_START}(\d{5,8})\s+(${AMOUNT})${STRAY_END}$`);
/** "+ Pant 2.0   2,00": the pant on one of it, no "qty *". */
const TILL_PANT_ONE = new RegExp(String.raw`^\+?\s*Pant\s*[\d.,]*\s+(${AMOUNT})$`);
/** TILL_ONE with its number misread: a short token with a digit in it, then the sum. */
const TILL_ONE_GARBLED = new RegExp(String.raw`^(?=\S*\d)\S{1,8}\s+(${AMOUNT})$`);
const TILL_PANT = new RegExp(
  String.raw`Pant\s*[\d.,]*\s+(\d{1,5})${TIMES}(${AMOUNT})\s+(${AMOUNT})$`,
);

/** Lines on a till receipt that sit between a name and its numbers and are not a name. */
/** A web receipt's packaging line under a product, "Flaska (500 ml)" or "Tomback, 15-buteljs (0 ml)": part of it. */
const PACKAGING = /^(?:[^\d].*)?\(\d+\s*ml\)$/i;

const TILL_NOISE = /^(Retur|\(Vanlig retur\)|Nr:\s*\S+)$/i;

/**
 * Any pant line, "+ Pant 2.0", "+ Pant 2.0 3*2,00" or "+ Pant 2.0 2*2.00 4,0", however much of it was read. Systembolaget
 * prints the pant under the product it is on, so it is never a name, even with its amounts lost or misread.
 */
const PANT_ANY = new RegExp(
  String.raw`^\+?\s*Pant\b\s*(\d+[.,]\d)?(?:\s+\d{1,5}${TIMES}(${AMOUNT}))?`,
);
/** An article line with no sum: "244404 5* 112,00". */
const TILL_NO_SUM = new RegExp(
  String.raw`^${STRAY_START}(\d{5,8})\s+(\d{1,5})${TIMES}(${AMOUNT})${STRAY_END}$`,
);
/** An article number alone, cut short by the paper's edge: "3901". The one of it, its sum on a line above. */
const TILL_ID_ALONE = /^\d{4,8}$/;
/**
 * A name line with an amount at its end, "Jinyu Junmai Ginjo 300ml 560,00", or only the end of a name, "330 28,80": a sum
 * drifted up from the line under it. Not two amounts.
 */
const TRAILING_AMOUNT = new RegExp(String.raw`^(?!${AMOUNT}\s)(\S.*?)\s+(${AMOUNT})$`);

/**
 * The receipt in a PDF's or a photo's text. Lines are as the text has them; runs of spaces between columns are fine.
 */
export function parseReceipt(text: string): Receipt {
  // Each kept with the number of its line in the text, which the lines read from it carry (ReceiptLine.rows).
  const rows = text
    .split(/\r?\n/)
    .map((l, at) => ({
      at,
      row: l
        .replace(/[\u2212\u2013]/g, "-")
        .replace(/\s+/g, " ")
        .trim(),
    }))
    .filter((r) => r.row);

  const lines: ReceiptLine[] = [];
  let date: string | undefined;
  let dateRow: number | undefined;
  let orderNumber: string | undefined;
  let totalOre: number | undefined;
  let refund = false;
  // The last name-looking line on a till receipt, waiting for its numbers, and where it was.
  let pendingName = "";
  let pendingAt: number | undefined;

  const push = (
    name: string,
    qty: number,
    price: number,
    sum: number,
    from: number[],
    id?: string,
  ) => {
    lines.push({
      name: name.trim(),
      systembolagetId: id,
      qty,
      priceOre: price,
      depositOre: 0,
      sumOre: sum,
      consistent: Math.abs(qty * price) === Math.abs(sum),
      rows: from,
    });
  };
  /** A till line's numbers, with the name above them when there was one, and a sum taken from a line above. */
  const tillRows = (at: number, from?: number) =>
    [...new Set([pendingAt, from, at])]
      .filter((r): r is number => r !== undefined)
      .sort((a, b) => a - b);

  // A photographed receipt that curls can carry its right column a line up from the names: the sum sits on the name
  // line (or a line of its own) above the article line, and the pant's sum on the article line. Nothing is guessed:
  // an amount is moved only where the line's own quantity times price comes to exactly it.
  /** An amount left over above, on a name line or a line of its own, that may be the next article line's sum. */
  let loose: { ore: number; at: number } | undefined;
  /** An article line's own last amount, when its sum was found above instead: the pant's sum, for the line under it. */
  let carried: number | undefined;
  /** Takes `loose` as the sum when it is quantity times price. */
  const sumAbove = (qty: number, price: number) =>
    loose && loose.ore === qty * price ? loose : undefined;
  const clearPending = () => {
    pendingName = "";
    pendingAt = undefined;
    loose = undefined;
  };

  // The line of text just before, to tell a packaging line straight under a product's.
  let prevAt = -1;
  // Where the products start (after the web header or the till's date line) and end (the total).
  let startAt = -1;
  let totalAt = Infinity;
  for (const { row, at } of rows) {
    const after = prevAt;
    prevAt = at;
    if (/^Vara\b.*\bAntal\b/i.test(row) || /[DCO0]atum:\s*\d{4}-/.test(row)) startAt = at;
    if (/^Återbetalningskvitto$/i.test(row)) refund = true;

    const delivered = /^Leveransdatum\s+(\d{4}-\d{2}-\d{2})/.exec(row);
    if (delivered) {
      date = delivered[1];
      dateRow = at;
    }
    const tillDate = /[DCO0]atum:\s*(\d{4}-\d{2}-\d{2})/.exec(row);
    if (tillDate && !date) {
      date = tillDate[1];
      dateRow = at;
    }
    const order = /^Beställningsnummer\s+(\S+)/.exec(row);
    if (order) orderNumber = order[1];

    // The web total, "Totalsumma 27 648,80", or a till's "Total 3 250,00 kr". Not "Totalt" in the VAT table.
    // The T can be lost at the paper's edge on a photo ("otal 425,90 kr"), and some tills print "Kr".
    const total = new RegExp(
      String.raw`^(?:Totalsumma|T?otal)\s+(${AMOUNT})(?:\s*[kK][rR])?$`,
    ).exec(row);
    if (total) {
      totalOre = oreOf(total[1]!);
      totalAt = Math.min(totalAt, at);
      continue;
    }

    let m = WEB_PANT.exec(row);
    if (m && lines.length > 0) {
      const last = lines[lines.length - 1]!;
      last.depositOre = oreOf(m[1]!);
      last.rows.push(at);
      continue;
    }
    m = TILL_PANT_ONE.exec(row);
    if (m && lines.length > 0) {
      lines[lines.length - 1]!.depositOre = oreOf(m[1]!);
      lines[lines.length - 1]!.rows.push(at);
      continue;
    }
    m = TILL_PANT.exec(row);
    if (m && lines.length > 0) {
      lines[lines.length - 1]!.depositOre = oreOf(m[2]!);
      lines[lines.length - 1]!.rows.push(at);
      carried = undefined;
      continue;
    }
    m = PANT_ANY.exec(row);
    if (m && lines.length > 0) {
      // The pant per unit: from its "qty * price", else the unit after "Pant", else the sum carried from the line above.
      const last = lines[lines.length - 1]!;
      const unit = m[1] ? Math.round(Number(m[1].replace(",", ".")) * 100) : undefined;
      const each =
        (m[2] ? oreOf(m[2]) : undefined) ??
        unit ??
        (carried !== undefined && last.qty > 0 ? Math.round(carried / last.qty) : undefined);
      if (each !== undefined) last.depositOre = each;
      last.rows.push(at);
      carried = undefined;
      continue;
    }
    m = TILL_LINE.exec(row);
    if (m) {
      const qty = Number(m[2]);
      const price = oreOf(m[3]!);
      let sum = oreOf(m[4]!);
      const above = qty * price === Math.abs(sum) ? undefined : sumAbove(qty, price);
      carried = undefined;
      if (above) {
        carried = sum;
        sum = above.ore;
      }
      push(pendingName, qty, price, sum, tillRows(at, above?.at), m[1]);
      clearPending();
      continue;
    }
    m = TILL_NO_SUM.exec(row);
    if (m) {
      const qty = Number(m[2]);
      const price = oreOf(m[3]!);
      const above = sumAbove(qty, price);
      if (above) {
        push(pendingName, qty, price, above.ore, tillRows(at, above.at), m[1]);
        carried = undefined;
        clearPending();
        continue;
      }
    }
    m = TILL_ONE.exec(row);
    if (m) {
      const sum = oreOf(m[2]!);
      push(pendingName, 1, Math.abs(sum), sum, tillRows(at), m[1]);
      carried = undefined;
      clearPending();
      continue;
    }
    if (TILL_ID_ALONE.test(row) && pendingName && loose && totalOre === undefined) {
      const sum = loose.ore;
      push(pendingName, 1, Math.abs(sum), sum, tillRows(at, loose.at));
      carried = undefined;
      clearPending();
      continue;
    }
    // One of it whose article number was misread ("1)2 118,00"), under a name and above the total. Without the
    // number it is matched by its name.
    m = TILL_ONE_GARBLED.exec(row);
    if (m && pendingName && totalOre === undefined) {
      const sum = oreOf(m[1]!);
      push(pendingName, 1, Math.abs(sum), sum, tillRows(at));
      carried = undefined;
      clearPending();
      continue;
    }
    const web = splitWebLine(row);
    // A name has letters. Without that, the VAT table's figures ("25,00 % 5 529,76 22 119,04 27 648,80") split into one.
    if (web && /\p{L}{2}/u.test(web.name) && !/^(Moms|Totalt|Betalt)/.test(web.name)) {
      push(web.name, web.qty, web.price, web.sum, [at]);
      continue;
    }
    const last = lines[lines.length - 1];
    if (last && PACKAGING.test(row) && last.rows[last.rows.length - 1] === after) {
      last.rows.push(at);
      continue;
    }
    // An amount alone on its line is a sum drifted up, not a name: the name above stays waiting.
    if (WHOLE_AMOUNT.test(row) && pendingName && totalOre === undefined) {
      loose = { ore: oreOf(row), at };
      continue;
    }
    if (!TILL_NOISE.test(row)) {
      const trailing = totalOre === undefined ? TRAILING_AMOUNT.exec(row) : null;
      pendingName = trailing ? trailing[1]! : row;
      pendingAt = at;
      loose = trailing ? { ore: oreOf(trailing[2]!), at } : undefined;
    }
  }

  const used = new Set(lines.flatMap((l) => l.rows));
  const anyAmount = new RegExp(AMOUNT);
  const missed = rows
    .filter(
      ({ row, at }) =>
        at > startAt &&
        at < totalAt &&
        !used.has(at) &&
        anyAmount.test(row) &&
        !/^(Antal varor|Moms|Totalt|Netto|Brutto|Avgift)\b/i.test(row),
    )
    .map((r) => r.at);

  return finish(lines, { date, dateRow, orderNumber, totalOre, refund, missed });
}

/** The kind and the balance, from the lines and the printed total. */
function finish(
  lines: ReceiptLine[],
  meta: {
    date?: string;
    dateRow?: number;
    orderNumber?: string;
    totalOre?: number;
    refund?: boolean;
    missed?: number[];
  },
): Receipt {
  const back = lines.some((l) => l.sumOre < 0);
  const kind = lines.length === 0 || meta.refund ? "none" : back ? "return" : "sale";
  const added = lines.reduce((s, l) => s + Math.abs(l.sumOre) + l.qty * l.depositOre, 0);
  const { totalOre } = meta;
  return {
    kind,
    date: meta.date,
    dateRow: meta.date === undefined ? undefined : meta.dateRow,
    orderNumber: meta.orderNumber,
    lines: kind === "none" ? [] : lines,
    totalOre,
    balanced: totalOre !== undefined && lines.length > 0 && added === Math.abs(totalOre),
    missed: kind === "none" ? [] : (meta.missed ?? []),
  };
}

// ── Matching ──

export interface MatchableProduct {
  id: string;
  name: string;
  abv?: number;
  volumeMl?: number;
  systembolagetId?: string;
  /** Receipt names a person has matched to it before. */
  receiptNames: string[];
}

export interface Match {
  productId: string | null;
  /** How it was found. "id" and "known" are certain; "name" is a guess for a person to confirm. */
  by: "id" | "known" | "name" | null;
}

/** A name folded for comparing: lower case, no accents, every run of non-letters one space. */
export function foldName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9%,]+/g, " ")
    .trim();
}

/** "6,3%" in a receipt name, as a number. */
export function abvOf(name: string): number | undefined {
  const m = /(\d{1,2}(?:[,.]\d{1,2})?)\s?%/.exec(name);
  return m ? Number(m[1]!.replace(",", ".")) : undefined;
}

/** "500 ml", "500ml", "brk330", "330" at the end, "SB 750": the size in millilitres. */
export function volumeOf(name: string): number | undefined {
  const ml = /(\d{3,4})\s?ml\b/i.exec(name) ?? /(?:brk|flaska|SB)\s?(\d{3,4})\b/i.exec(name);
  if (ml) return Number(ml[1]);
  const tail = /\b(\d{3,4})$/.exec(name.trim());
  return tail ? Number(tail[1]) : undefined;
}

/** Words that say nothing about which product it is. */
const FILLER = new Set(["brk", "burk", "flaska", "ml", "cl", "sb", "glas", "pet"]);

function words(s: string): string[] {
  return foldName(s)
    .split(" ")
    .filter((w) => w.length > 1 && !/^[\d,%]+$/.test(w) && !FILLER.has(w));
}

/**
 * The product a receipt line is, or null. By article number first, then a name a person matched before, then a guess:
 * the product whose name shares the most words, among those whose strength and size do not contradict the receipt.
 * A guess needs more than half the receipt's words, so a stranger is left for a person rather than matched wrongly.
 */
export function matchLine(line: ReceiptLine, products: MatchableProduct[]): Match {
  if (line.systembolagetId) {
    const hit = products.find((p) => p.systembolagetId === line.systembolagetId);
    if (hit) return { productId: hit.id, by: "id" };
  }
  const folded = foldName(line.name);
  const known = products.find((p) => p.receiptNames.some((n) => foldName(n) === folded));
  if (known) return { productId: known.id, by: "known" };

  const abv = abvOf(line.name);
  const volume = volumeOf(line.name);
  const mine = words(line.name);
  if (mine.length === 0) return { productId: null, by: null };

  let best: { id: string; score: number } | null = null;
  for (const p of products) {
    if (abv !== undefined && p.abv !== undefined && Math.abs(p.abv - abv) > 0.05) continue;
    if (volume !== undefined && p.volumeMl !== undefined && p.volumeMl !== volume) continue;
    const theirs = words(p.name);
    // A receipt truncates words ("Mün" for "München"), so a word counts when one starts the other.
    const shared = mine.filter((w) =>
      theirs.some((t) => t.startsWith(w) || (w.length >= 4 && w.startsWith(t))),
    ).length;
    const score = shared / mine.length;
    if (score > 0.5 && (!best || score > best.score)) best = { id: p.id, score };
  }
  return best ? { productId: best.id, by: "name" } : { productId: null, by: null };
}
