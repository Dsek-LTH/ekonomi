// An invoice's rows are mostly printed without moms ("S:a netto", "Nettopris"), while its fördelning is in what is
// paid, moms included. So the rows read off an invoice (receipt-rows.ts) get their moms before they are given to
// cost centres.
//
// The moms comes from the invoice itself:
//
// - A row that prints its own rate ("25 %") gets that rate.
// - The moms table says what each rate is reckoned on and what it comes to ("Momspliktigt belopp 3 998,09" over
//   "Moms 12% 479,77", "Momspl. belopp 538,30" over "Moms 25% 134,58"). The rows without a rate take what is left of
//   the moms. With one rate they all get it. With several, each rate gets the rows whose sum is its base exactly.
//   When several sets of rows are, the names tell which: the rows that name no food at 25 %, with the fewest changed
//   that make every sum. A row never gets anything but a rate the invoice has. Where that rate is not certain the row
//   says so (`guess`), and the reader can set it (row-vat.ts).
//
// The rows are only taken to be without moms when they add up to what the moms is reckoned on (or carry rates of
// their own). Rows that already add up to the total, or an invoice with no moms table, are left as they are.
import { fold, linesOf, type DocWord } from "@/lib/domain/invoice-extract/text";
import { readAmount } from "@/lib/domain/invoice-extract/values";
import { apportion } from "@/lib/domain/row-vat";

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
  /(tallrik|gaffel|kniv|sked|bestick|mugg|\w*glas\b|servett|sopsack|plastpase|papperspase|folie|bakplatspapper|bakpapper|diskmedel|handdisk|diskborste|disksvamp|kokssvamp|wettex|tval|rengoring|allrengoring|ytrengoring|varmeljus|stearinljus|blockljus|batteri|biljett|hushallspapper|toalettpapper|handduk|lunchserv|servis|engangs|eng\.?hand|handske|sugror|tandpetare|grillkol|tandvatska|tandare|kaffefilter|ballong|bordsduk|tejp|plastlock|lock till|bagare|pappmugg|kopp\b|kasse|fryspase|plastfilm|aluminiumform|engangsform|pinnar|grillspett|tandsticka|trasa|mikrofiber|skurmedel|tvattmedel|handsprit|ytspray|torkpapper|pappershandduk|hushallsrulle|toapapper|duk\b|stearin|gasol|matlada|plastlada|penna|toalettpap|hushpap|plastgl|pappgl|plastbest|alufolie|kaffefilt|assiett|combifork|\btallr\b|dukrulle|torkrulle|middagserv|hamb\.?ficka|smorgasficka|pizzakart|pizza kart|pizw\b|upplagg fat|amuse.bouc|hot cup|handsk|\bsack ?\d+p|mopp\b|fryspas|konservoppnare|\block ?\d+p|salladsf\b|mikrofr\b|\w*lager 30l|\bpant fat|\bfat ?\d* 30l|kockrock|kockskjorta|kockmossa|parasoll|grillbrikett|maskindisk|\blikor\b|vodka)/;

/** A deposit on a bottle or a can, at 0 % on a wholesaler's invoice. */
const PANT = /\bpant/;

/** A crate that goes back ("RETURBACK 33CL M GLAS", "RETURLÅDA HEL"): named for its glass, but a deposit, at 0 %. */
const CRATE = /\bretur(b|lad)/;

/** A drink by the centilitre with its strength in the name ("VODKA 70CL 37,5%"). Cream says its fat, but in dl or l. */
const STRENGTH = /\d ?cl\b.*?\b(\d{1,2}(?:[.,]\d)?) ?%/;

/** Whether a row names a thing at 25 % among food: what is no food (`NOT_FOOD`), or alcohol over 2,25 %. */
export function notFood(text: string): boolean {
  const name = fold(text);
  if (NOT_FOOD.test(name)) return true;
  const strength = STRENGTH.exec(name);
  return strength != null && Number(strength[1]!.replace(",", ".")) > 2.25;
}

/** How many combinations closestSplit looks through at a size. With more, one of them fits by chance too often. */
const MAX_COMBINATIONS = 2500;

/**
 * Which items are the ones adding up to `target`, going by a guess for each (`guess`) and the sum: the guess with the
 * fewest items changed, at most three, that makes the target exactly. Null when the fewest can be chosen in several
 * ways, or among so many that a fit says little. Items alike are one, with a count. Gives how many of each.
 */
export function closestSplit(
  items: readonly { amount: number; count: number; guess: boolean }[],
  target: number,
): number[] | null {
  const taken = items.map((it) => (it.guess ? it.count : 0));
  const gap = target - items.reduce((s, it, i) => s + it.amount * taken[i]!, 0);
  if (gap === 0) return taken;
  // A change is an item's rows, one or more of them, moved to the other side.
  const moves = items.flatMap((it, item) =>
    Array.from({ length: it.count }, (_, k) => {
      const by = it.guess ? -(k + 1) : k + 1;
      return { item, by, amount: by * it.amount };
    }),
  );
  let combinations = 1;
  for (let size = 1; size <= 3; size++) {
    combinations = (combinations * (moves.length - size + 1)) / size;
    if (combinations > MAX_COMBINATIONS) return null;
    const fits: (typeof moves)[] = [];
    const look = (from: number, left: number, chosen: typeof moves) => {
      if (chosen.length === size) {
        if (left === 0) fits.push(chosen);
        return;
      }
      for (let i = from; i < moves.length && fits.length < 2; i++) {
        const m = moves[i]!;
        if (chosen.some((c) => c.item === m.item)) continue;
        look(i + 1, left - m.amount, [...chosen, m]);
      }
    };
    look(0, gap, []);
    if (fits.length > 1) return null;
    if (fits.length === 1) {
      for (const m of fits[0]!) taken[m.item]! += m.by;
      return taken;
    }
  }
  return null;
}

/** The most steps nearestSplit takes, a fraction of a second. */
const MAX_STEPS = 150_000_000;

/**
 * Which rows add up to `target` exactly with the fewest changed from the guess, however many that is and whether or not
 * others do as well. Null when no rows make it, or it would take too long to say.
 */
export function nearestSplit(
  rows: readonly { amount: number; guess: boolean }[],
  target: number,
): boolean[] | null {
  // A row below zero is reckoned as one taken from the start, that can be left out: then every step is upwards.
  const below = rows.map((r) => r.amount < 0);
  const size = rows.map((r) => Math.abs(r.amount));
  let goal = target - rows.reduce((s, r) => s + Math.min(0, r.amount), 0);
  const all = size.reduce((s, a) => s + a, 0);
  if (goal < 0 || goal > all) return null;
  // The rows left out make up the rest, which may be the shorter way.
  const inverted = goal > all / 2;
  if (inverted) goal = all - goal;
  const flip = below.map((b) => b !== inverted);
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const unit = size.reduce(gcd, 0) || 1;
  if (goal % unit !== 0) return null;
  const end = goal / unit;
  if (rows.length * (end + 1) > MAX_STEPS) return null;

  const NEVER = 60_000;
  const cost = new Uint16Array(end + 1).fill(NEVER);
  cost[0] = 0;
  // Per row, a bit for each sum: whether it is in the best way there.
  const used = rows.map((r, k) => {
    const bits = new Uint8Array((end >> 3) + 1);
    const step = size[k]! / unit;
    const guess = r.guess !== flip[k]!;
    const without = guess ? 1 : 0;
    const withIt = guess ? 0 : 1;
    for (let s = end; s >= 0; s--) {
      const a = cost[s]! + without;
      const b = s >= step ? cost[s - step]! + withIt : NEVER;
      if (b < a) bits[s >> 3]! |= 1 << (s & 7);
      cost[s] = Math.min(a, b, NEVER);
    }
    return bits;
  });
  if (cost[end]! >= NEVER) return null;
  const taken = rows.map(() => false);
  let s = end;
  for (let k = rows.length - 1; k >= 0; k--) {
    const inIt = (used[k]![s >> 3]! & (1 << (s & 7))) !== 0;
    if (inIt) s -= size[k]! / unit;
    taken[k] = inIt !== flip[k]!;
  }
  return taken;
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
  /** The rate it got, in per cent, always one the invoice has. Null when no moms was put on it. */
  rate: number | null;
  /**
   * The rate is not certain. `tie`: several choices of rows add up, and this row was moved from what its name says to
   * make one of them. `sum`: the rows do not add up to the moms table (one is misread or missing), so it goes by name.
   */
  guess?: "tie" | "sum";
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
  const tableVat = [...table.rates.entries()].reduce<number | null>(
    // A 0 % rate has no moms, printed or not.
    (s, [r, t]) => (s == null ? null : r === 0 ? s : t.vat == null ? null : s + t.vat),
    0,
  );
  const withMoms = [...table.rates.entries()].filter(([r, t]) => r !== 0 && (t.vat ?? 1) !== 0);
  if (!rated) {
    if (base == null) return asPrinted;
    // Not adding up: printed with their moms, or with one rate too little to go by. With several a row is misread.
    if (!near(sum, base) && (withMoms.length < 2 || near(sum, base + (tableVat ?? 0))))
      return asPrinted;
  }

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

  const sumOf = (idx: readonly number[]) => idx.reduce((s, i) => s + rows[i]!.amount, 0);
  /** Gives rows a rate. The table's moms where it is the rate's on them, give or take its rounding, so they come to what is paid. */
  const give = (idx: readonly number[], rate: number, guess?: (i: number) => VatRow["guess"]) => {
    const part = sumOf(idx);
    const t = table.rates.get(rate);
    const printed = own.some((r) => r === rate);
    const vat =
      t?.vat != null && !printed && Math.abs(t.vat - (part * rate) / 100) <= 5
        ? t.vat
        : Math.round((part * rate) / 100);
    const shares = apportion(
      idx.map((i) => (part === 0 ? 0 : (rows[i]!.amount * vat) / part)),
      vat,
    );
    idx.forEach((i, k) => {
      const net = rows[i]!.amount;
      const g = guess?.(i);
      out[i] = { amount: net + shares[k]!, net, rate, ...(g && { guess: g }) };
    });
  };

  // What each rate has left to be made up, less the rows that print it. The rates are taken off one at a time and the
  // last has the rest: first 0 % (pant), then 25 %, the two a name says something of.
  const place = (r: number) => (r === 0 ? 0 : r === 25 ? 1 : 2);
  const left = [...table.rates.entries()]
    .map(([rate, t]) => {
      const whole =
        t.base ?? (rate === 0 ? 0 : t.vat != null ? Math.round((t.vat * 100) / rate) : 0);
      const taken = out.reduce(
        (s, r, i) => (own[i] === rate || (rate === 0 && free.has(i)) ? s + r.net : s),
        0,
      );
      return { rate, base: whole - taken };
    })
    .filter((r) => Math.abs(r.base) > 1)
    .sort((a, b) => place(a.rate) - place(b.rate));
  if (left.length === 0) return out;

  // At 0 % is mostly the crates that go back, and the pant on bottles and cans at the rate of the drink. Some
  // suppliers have the pant at 0 % too, so the first of these that makes up the 0 % base is taken.
  const goal0 = left.find((r) => r.rate === 0)?.base;
  const zeroGuesses = [/\breturlad/, CRATE, PANT, /\b(pant|returb|returlad)/].map(
    (re) => (i: number) => re.test(fold(rows[i]!.text)),
  );
  const zeroGuess =
    zeroGuesses.find((g) => goal0 != null && sumOf(open.filter(g)) === goal0) ?? zeroGuesses[0]!;
  const named = (i: number, rate: number) => {
    const crate = CRATE.test(fold(rows[i]!.text));
    if (rate === 0) return zeroGuess(i);
    return rate === 25 && !crate && notFood(rows[i]!.text);
  };
  const fits = Math.abs(sumOf(open) - left.reduce((s, r) => s + r.base, 0)) <= 100;
  let rest = open;
  // With a row misread or missing no rate is certain, even where a base is made up.
  let unsure = !fits;
  const moved = new Set<number>();
  left.forEach(({ rate, base: goal }, at) => {
    if (at === left.length - 1) {
      give(rest, rate, (i) => (unsure ? "sum" : moved.has(i) ? "tie" : undefined));
      return;
    }
    const guess = (i: number) => named(i, rate);
    let taken = surely(rows, rest, goal, guess);
    // Two rates left and the rows not adding up: the other may be the one with every row in place.
    if (!taken && !fits && at === left.length - 2) {
      const others = surely(rows, rest, left[at + 1]!.base, (i) => !guess(i));
      if (others) taken = new Set(rest.filter((i) => !others.has(i)));
    }
    if (!taken && fits) {
      const split = nearestSplit(
        rest.map((i) => ({ amount: rows[i]!.amount, guess: guess(i) })),
        goal,
      );
      if (split) {
        taken = new Set(rest.filter((_, k) => split[k]));
        for (const i of rest) if (taken.has(i) !== guess(i)) moved.add(i);
      }
    }
    if (!taken) {
      taken = new Set(rest.filter(guess));
      unsure = true;
    }
    const mine = taken;
    give(
      rest.filter((i) => mine.has(i)),
      rate,
      (i) => (unsure ? "sum" : moved.has(i) ? "tie" : undefined),
    );
    rest = rest.filter((i) => !mine.has(i));
  });
  return out;
}

/**
 * The rows of `among` that make up `goal`, when that can be told for certain: only one set of them does, or one is
 * nearer than any other to what the names say (`guess`). Rows alike (the same text and price) are one item: which of
 * them is taken makes no difference.
 */
function surely(
  rows: readonly { text: string; amount: number }[],
  among: readonly number[],
  goal: number,
  guess: (i: number) => boolean,
): Set<number> | null {
  if (among.length > 400) return null;
  const groups = new Map<string, number[]>();
  for (const i of among) {
    const key = `${rows[i]!.amount}|${fold(rows[i]!.text)}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const list = [...groups.values()];
  const items = list.map((g) => ({
    amount: rows[g[0]!]!.amount,
    count: g.length,
    guess: guess(g[0]!),
  }));
  const whole = items.reduce((s, it) => s + it.amount * it.count, 0);
  // The smaller part is the quicker to look for.
  const other = whole - goal;
  const smaller =
    other < goal
      ? onlyChoice(items, other)?.map((n, k) => items[k]!.count - n)
      : onlyChoice(items, goal);
  const counts = smaller ?? closestSplit(items, goal);
  return counts ? new Set(list.flatMap((g, k) => g.slice(0, counts[k]))) : null;
}
