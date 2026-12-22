// An invoice's rows are mostly printed without moms ("S:a netto", "Nettopris"), while its fördelning is in what is
// paid, moms included. So the rows read off an invoice (receipt-rows.ts) get their moms before they are given to
// cost centres.
//
// The moms comes from the invoice itself:
//
// - A row that prints its own rate ("25 %") gets that rate.
// - The moms table says what each rate is reckoned on and what it comes to ("Momspliktigt belopp 3 998,09" over
//   "Moms 12% 479,77", "Momspl. belopp 538,30" over "Moms 25% 134,58"). The rows without a rate share what is left of
//   the moms. With one rate they all get it. With two, the rows whose sum is the base of one rate exactly, if only one
//   set of rows is, get that rate and the rest the other. Otherwise each row gets its share of the moms by its
//   amount: right in sum, if not row by row.
//
// The rows are only taken to be without moms when they add up to what the moms is reckoned on (or carry rates of
// their own). Rows that already add up to the total, or an invoice with no moms table, are left as they are.
import { fold, linesOf, type DocWord } from "@/lib/domain/invoice-extract/text";
import { readAmount } from "@/lib/domain/invoice-extract/values";

/** A rate printed on its own, or in "Moms 12%". */
const RATE = /(?:^|\s)(25|12|6|0)(?:[,.]0+)? ?%/;

/** A line saying what the moms is reckoned on. */
const BASE =
  /\b(momspl\w*|momsfri\w*|momspliktigt|momsunderlag|underlag|exkl\.? moms|exkl moms|varuvarde|netto)\b/;

/** A line with the moms itself: it begins with it ("Moms 12% 479,77"). A group of rows named for its rate
 *  ("Emballage 25% moms 38,40") is no moms. */
const VAT = /^(varav |summa |total |tot\.? )?moms\b/;

/** One rate in the moms table: what it is reckoned on and the moms, öre, either missing if not printed. */
interface VatRate {
  base: number | null;
  vat: number | null;
}

export interface VatTable {
  /** Per rate, in per cent. */
  rates: Map<number, VatRate>;
  /** The invoice's sum without moms, öre, if printed ("Summa exkl. moms"). */
  net: number | null;
}

/** The last amount with öre on a line, from its words. */
function lastAmount(texts: string[]): number | null {
  for (let end = texts.length; end > 0; end--) {
    for (let n = Math.min(3, end); n >= 1; n--) {
      const a = readAmount(texts.slice(end - n, end).join(" "));
      if (a && !a.whole) return a.ore;
    }
  }
  return null;
}

/** The invoice's moms table, line by line: "Momspl. belopp X" belongs to the rate on the line under it. */
export function vatTable(words: readonly DocWord[]): VatTable {
  const rates = new Map<number, VatRate>();
  let net: number | null = null;
  let pendingBase: number | null = null;
  for (const line of linesOf(words)) {
    const texts = line.words
      .map((i) => words[i]!.text)
      .join(" ")
      .split(" ");
    const folded = fold(texts.join(" "));
    const amount = lastAmount(texts);
    const rate = RATE.exec(folded);
    const isBase = BASE.test(folded);
    if (amount == null) {
      pendingBase = null;
      continue;
    }
    if (isBase) {
      if (rate) {
        const r = Number(rate[1]);
        rates.set(r, { base: amount, vat: rates.get(r)?.vat ?? null });
        pendingBase = null;
      } else if (/\b(summa|totalt?|sum)\b/.test(folded)) {
        net = amount;
        pendingBase = null;
      } else pendingBase = amount;
      continue;
    }
    if (VAT.test(folded) && rate) {
      const r = Number(rate[1]);
      const was = rates.get(r);
      rates.set(r, { base: pendingBase ?? was?.base ?? null, vat: amount });
    }
    pendingBase = null;
  }
  return { rates, net };
}

/** A rate the row prints itself, in per cent. */
export function rowRate(text: string): number | null {
  // After the row's unit price, as a column: "48  23,26  25 %". One in the name is something else, the fat of a
  // cream ("GRÄDDFIL 5DL 12%  2,00 ST  17,90") or the strength of a drink.
  const folded = fold(text);
  const m = RATE.exec(folded);
  if (!m) return null;
  const before = folded.slice(0, m.index).split(" ");
  return before.some((w) => readAmount(w)?.whole === false) ? Number(m[1]) : null;
}

/**
 * Things a food wholesaler sells at 25 % among its food at 6 or 12: what is laid, eaten off, cleaned or lit with.
 * Folded (no å, ä, ö), with the wholesalers' short forms ("TOALETTPAP", "PLASTGL"). "glas" ends a word so that
 * "glass" (ice cream) is food.
 */
const NOT_FOOD =
  /(tallrik|gaffel|kniv|sked|bestick|mugg|\w*glas\b|servett|sopsack|plastpase|papperspase|folie|bakplatspapper|bakpapper|diskmedel|handdisk|diskborste|disksvamp|kokssvamp|wettex|tval|rengoring|allrengoring|ytrengoring|varmeljus|stearinljus|blockljus|batteri|biljett|hushallspapper|toalettpapper|handduk|lunchserv|servis|engangs|eng\.?hand|handske|sugror|tandpetare|grillkol|tandvatska|tandare|kaffefilter|ballong|bordsduk|tejp|plastlock|lock till|bagare|pappmugg|kopp\b|kasse|fryspase|plastfilm|aluminiumform|engangsform|pinnar|spett|tandsticka|trasa|mikrofiber|skurmedel|tvattmedel|handsprit|ytspray|torkpapper|pappershandduk|hushallsrulle|toapapper|duk\b|stearin|gasol|matlada|plastlada|penna|toalettpap|hushpap|plastgl|pappgl|plastbest|alufolie|kaffefilt)/;

/** A deposit on a bottle or a can, at 0 % on a wholesaler's invoice. */
const PANT = /\bpant/;

/** Whether a row names a thing that is no food (`NOT_FOOD`). */
export function notFood(text: string): boolean {
  return NOT_FOOD.test(fold(text));
}

/**
 * The most rows among `amounts` that add up to `target` exactly, by their places, or null if none do. Öre, all
 * positive. Left untried when it would take too long.
 */
export function largestSubset(amounts: readonly number[], target: number): number[] | null {
  if (target <= 0 || amounts.some((a) => a < 0)) return null;
  if (amounts.length * (target + 1) > 20_000_000) return null;
  // most[s]: the most rows reaching s, -1 for none. Kept row by row, to trace the rows back.
  const layers: Int16Array[] = [];
  let cur = new Int16Array(target + 1).fill(-1);
  cur[0] = 0;
  for (const a of amounts) {
    layers.push(cur);
    const next = cur.slice();
    for (let s = target; s >= a; s--) {
      const from = cur[s - a]!;
      if (from >= 0 && from + 1 > next[s]!) next[s] = from + 1;
    }
    cur = next;
  }
  if (cur[target]! < 0) return null;
  const taken: number[] = [];
  let s = target;
  let want = cur[target]!;
  for (let i = amounts.length - 1; i >= 0; i--) {
    const before = layers[i]!;
    // Without this row the sum is reached with as many rows: leave it out.
    if (before[s] === want) continue;
    taken.push(i);
    s -= amounts[i]!;
    want--;
  }
  return s === 0 ? taken.reverse() : null;
}

/**
 * Whether a row with its own rate prints its sum with the moms in it: its unit price times its quantity, with the
 * moms, is its sum ("Sandwich Press  559,20  1  25 %  699,00"), and without the moms is not. Most invoices print the
 * sum without ("48  23,26  25 %  1.116,48").
 */
export function grossAlready(text: string, amount: number, rate: number): boolean {
  if (rate === 0) return false;
  const parts = text.split(/\s+/);
  const prices: number[] = [];
  const counts: number[] = [1];
  for (const p of parts) {
    if (/%$/.test(p)) continue;
    const a = readAmount(p);
    if (!a) continue;
    if (a.whole) counts.push(a.ore / 100);
    else {
      prices.push(a.ore);
      // "1,00" and "6.00" are as often a quantity.
      if (a.ore % 100 === 0) counts.push(a.ore / 100);
    }
  }
  const near = (x: number) => Math.abs(x - Math.abs(amount)) <= 1;
  let gross = false;
  for (const u of prices)
    for (const q of counts) {
      if (near(u * q)) return false;
      if (near(Math.round((u * q * (100 + rate)) / 100))) gross = true;
    }
  return gross;
}

export interface VatRow {
  /** With moms, öre, signed. */
  amount: number;
  /** As printed, öre, signed. */
  net: number;
  /** The rate it got, in per cent, or null for a share of the moms reckoned on its amount. */
  rate: number | null;
}

/** Rounded to öre, keeping the sum: the largest remainders get the öre left over. */
function apportion(exact: number[], total: number): number[] {
  const floor = exact.map(Math.floor);
  let left = total - floor.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floor[i]!++;
    left--;
  }
  return floor;
}

/**
 * How many of each item make up `target` exactly, if one choice does and no other. An item is a set of rows alike
 * (the same thing at the same price, printed on two lines): which of them is taken makes no difference, so it is no
 * second choice. Two choices that both do leave the rates unknown row by row. Öre, all positive. Left untried when it
 * would take too long.
 */
export function onlyChoice(
  items: readonly { amount: number; count: number }[],
  target: number,
): number[] | null {
  if (target <= 0 || items.some((it) => it.amount < 0)) return null;
  if (items.reduce((s, it) => s + it.count, 0) * (target + 1) > 40_000_000) return null;
  // ways[s]: how many choices reach s, held at 2 (more than one is as bad as many). Kept item by item, to trace
  // the one choice back.
  const ways: Uint8Array[] = [];
  let cur = new Uint8Array(target + 1);
  cur[0] = 1;
  for (const it of items) {
    ways.push(cur);
    const next = new Uint8Array(target + 1);
    for (let s = 0; s <= target; s++) {
      if (!cur[s]) continue;
      for (let k = 0; k <= it.count; k++) {
        const t = s + k * it.amount;
        if (t > target) break;
        const v = next[t]! + cur[s]!;
        next[t] = v > 2 ? 2 : v;
        if (it.amount === 0) break;
      }
    }
    cur = next;
  }
  if (cur[target] !== 1) return null;
  // One choice: from the last item back, the one number of it that leaves a sum the items before could reach.
  const taken = items.map(() => 0);
  let s = target;
  for (let i = items.length - 1; i >= 0; i--) {
    const before = ways[i]!;
    const it = items[i]!;
    let k = 0;
    while (k <= it.count && s - k * it.amount >= 0 && !before[s - k * it.amount]) k++;
    if (k > it.count || s - k * it.amount < 0) return null;
    taken[i] = k;
    s -= k * it.amount;
  }
  return s === 0 ? taken : null;
}

/**
 * The rows with their moms. Left as printed when nothing says they are without it: the invoice has no moms table
 * and no row prints a rate, or the rows do not add up to what the moms is reckoned on.
 */
export function withVat(
  rows: readonly { text: string; amount: number }[],
  words: readonly DocWord[],
): VatRow[] {
  const asPrinted = rows.map((r) => ({ amount: r.amount, net: r.amount, rate: null }));
  if (rows.length === 0) return asPrinted;
  const table = vatTable(words);
  // A rate the table does not have is no rate of the row's, when there is a table.
  const own = rows.map((r) => {
    const rate = rowRate(r.text);
    return rate != null && (table.rates.size === 0 || table.rates.has(rate)) ? rate : null;
  });
  const sum = rows.reduce((s, r) => s + r.amount, 0);

  // What the moms is reckoned on in all: printed, or the bases of the rates, or each rate's moms back to its base.
  const bases = [...table.rates.entries()].map(
    ([r, t]) => t.base ?? (r === 0 ? 0 : t.vat != null ? Math.round((t.vat * 100) / r) : null),
  );
  const base =
    table.net ??
    (bases.length && bases.every((b) => b != null)
      ? bases.reduce<number>((s, b) => s + b!, 0)
      : null);
  const near = (a: number, b: number) =>
    Math.abs(a - b) <= Math.max(100, Math.round(Math.abs(b) * 0.002));
  const rated = own.some((r) => r != null);
  if (!rated && (base == null || !near(sum, base))) return asPrinted;

  const out: VatRow[] = rows.map((r, i) => {
    const rate = own[i];
    if (rate == null) return { amount: r.amount, net: r.amount, rate: null };
    if (grossAlready(r.text, r.amount, rate)) {
      return { amount: r.amount, net: Math.round((r.amount * 100) / (100 + rate)), rate };
    }
    return { amount: Math.round((r.amount * (100 + rate)) / 100), net: r.amount, rate };
  });
  // Pant at 0 %, when the table has a 0 % base and the pant rows make it up ("Momsfritt 240,00"): set apart
  // before the moms is shared, so it takes none.
  const unrated = rows.flatMap((_, i) => (own[i] == null ? [i] : []));
  const zero = table.rates.get(0)?.base ?? 0;
  const pant = unrated.filter((i) => PANT.test(fold(rows[i]!.text)));
  const free =
    zero !== 0 && pant.reduce((s, i) => s + rows[i]!.amount, 0) === zero
      ? new Set(pant)
      : new Set<number>();
  for (const i of free) out[i] = { amount: rows[i]!.amount, net: rows[i]!.amount, rate: 0 };
  const open = unrated.filter((i) => !free.has(i));
  if (open.length === 0) return out;

  // The moms left for the rows without a rate: the table's, less what the rated rows took at their rates.
  // A 0 % rate has no moms, printed or not.
  const tableVat = [...table.rates.entries()].reduce<number | null>(
    (s, [r, t]) => (s == null ? null : r === 0 ? s : t.vat == null ? null : s + t.vat),
    0,
  );
  const taken = out.reduce((s, r, i) => (own[i] == null ? s : s + (r.amount - r.net)), 0);
  const withRates = [...table.rates.entries()].filter(([r, t]) => r !== 0 && (t.vat ?? 1) !== 0);
  const openSum = open.reduce((s, i) => s + rows[i]!.amount, 0);

  const give = (idx: number[], rate: number | null, vat: number) => {
    const part = idx.reduce((s, i) => s + rows[i]!.amount, 0);
    const shares = apportion(
      idx.map((i) => (part === 0 ? 0 : (rows[i]!.amount * vat) / part)),
      vat,
    );
    idx.forEach(
      (i, k) => (out[i] = { amount: rows[i]!.amount + shares[k]!, net: rows[i]!.amount, rate }),
    );
  };
  const vatAt = (rate: number, of: number) => {
    const t = table.rates.get(rate);
    return t?.vat != null && t.base != null && near(of, t.base)
      ? t.vat
      : Math.round((of * rate) / 100);
  };

  if (withRates.length === 1) {
    const [rate] = withRates[0]!;
    const vat = tableVat != null && !rated ? tableVat : vatAt(rate, openSum);
    give(open, rate, vat);
    return out;
  }
  if (withRates.length === 2 && !rated) {
    // Which rows are which rate: the rows that make up the smaller base exactly, if only one set of them does.
    const [[r1, t1], [r2, t2]] = withRates as [[number, VatRate], [number, VatRate]];
    const b1 = t1.base ?? (t1.vat != null ? Math.round((t1.vat * 100) / r1) : null);
    const b2 = t2.base ?? (t2.vat != null ? Math.round((t2.vat * 100) / r2) : null);
    if (b1 != null && b2 != null && open.length <= 400) {
      const [small, smallRate, otherRate] = b1 <= b2 ? [b1, r1, r2] : [b2, r2, r1];
      // Rows alike (the same text and price) are one item: which of them is taken makes no difference.
      const groups = new Map<string, number[]>();
      for (const i of open) {
        const key = `${rows[i]!.amount}|${fold(rows[i]!.text)}`;
        groups.set(key, [...(groups.get(key) ?? []), i]);
      }
      const list = [...groups.values()];
      const counts = onlyChoice(
        list.map((g) => ({ amount: rows[g[0]!]!.amount, count: g.length })),
        small,
      );
      if (counts) {
        const inSmall = list.flatMap((g, k) => g.slice(0, counts[k]));
        const inOther = list.flatMap((g, k) => g.slice(counts[k]));
        give(inSmall, smallRate, vatAt(smallRate, small));
        give(inOther, otherRate, vatAt(otherRate, openSum - small));
        return out;
      }
      // Many sets make it up (a long invoice): the 25 % base from the rows that name no food (plates, forks,
      // washing-up liquid), if those make it up exactly. The rest is the food at the other rate.
      if (Math.max(r1, r2) === 25) {
        const [high, low] = r1 === 25 ? [b1, r2] : [b2, r1];
        const candidates = open.filter((i) => notFood(rows[i]!.text));
        const picked = largestSubset(
          candidates.map((i) => rows[i]!.amount),
          high,
        );
        if (picked) {
          const inHigh = new Set(picked.map((k) => candidates[k]!));
          const highVat = vatAt(25, high);
          const food = open.filter((i) => !inHigh.has(i));
          const foodSum = food.reduce((s, i) => s + rows[i]!.amount, 0);
          give([...inHigh], 25, highVat);
          // The food takes the rest of the table's moms, so the rows come to what is paid.
          give(food, low, tableVat != null ? tableVat - highVat : vatAt(low, foodSum));
          return out;
        }
      }
    }
  }
  // Rates unknown row by row: each row gets its share of the moms by its amount.
  if (tableVat != null && tableVat > 0) {
    give(open, null, Math.max(0, tableVat - taken));
    return out;
  }
  return out;
}
