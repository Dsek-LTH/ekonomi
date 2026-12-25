// What a delivery sheet is while it is being filled in: the draft in the browser, the receipt read onto it, and the
// drink groups its utlägg is split by. See delivery-client.tsx.
import type { ReadReceipt } from "@/app/api/stock/receipt/route";

/** How the purchase was paid, and so which utlägg Spara opens. NONE: a supplier invoice, or an utlägg already made. */
export type PaidWith = "REIMBURSEMENT" | "CARD" | "NONE";

/**
 * Which sheet this is: a delivery in from the seller (PURCHASE, /delivery), or goods back to it for a refund
 * (SUPPLIER_RETURN, /return). A return's utlägg is a card utlägg with a negative amount, matched against the refund
 * coming into the bank. A refund to a member's own card is not offered: the money went back to them, so there is
 * nothing for the section to claim.
 */
export type Direction = "in" | "return";

/** The sheet as it stands, unsent, stored as one object in localStorage (lib/ui/use-local-draft.ts). Quantities are the typed text (`24*10+30`), not resolved numbers. */
export type Draft = {
  /** The products on the sheet, in the order they were put there. */
  rows: string[];
  /** What is in each row's box, keyed by product id. */
  typed: Record<string, string>;
  occurredAt: string;
  /** What the delivery was bought for, "Höstsittningen": free text written onto every row as its note. Not a StockEvent link, since an `eventId` enters that night's arithmetic (`stock.eventOnNightOnly`). */
  note: string;
  /** Null until chosen: then the stock's default (`makesExpense`). */
  paidWith: PaidWith | null;
  /** The utlägg's rows, one per drink group (`splitOf`): the cost centre and comment chosen for each. */
  split?: Partial<Record<SplitKey, { code: string; comment: string }>>;
  /** The day the sheet was begun (lib/stock/sheet-day.ts). */
  openedOn?: string;
  /** The utlägg a Spara made before a row was refused. The rows left go on it, not on a second one. */
  expenseId?: string;
};

/**
 * The utlägg's rows. Alcohol is accounted for apart by its group (öl, övrig jästdryck, vin, spritdryck,
 * alkoholdrycksliknande preparat), so the utlägg has one row per group bought, each with its own cost centre and
 * comment. ALCOHOL_FREE is the receipt's alcohol-free lines, which are not on the stock. OTHER is what has no group
 * (the café's wares). In the order the restaurangrapport lists them.
 */
export const SPLIT_KEYS = [
  "OL",
  "OVRIG_JASTDRYCK",
  "VIN",
  "SPRITDRYCK",
  "ALKOHOLDRYCKSLIKNANDE",
  "ALCOHOL_FREE",
  "OTHER",
] as const;
export type SplitKey = (typeof SPLIT_KEYS)[number];

/** The cost centre last chosen for each group, kept per stock so the next delivery starts with them. */
export const splitMemoryKey = (stock: string) => `stock:split:${stock}`;

/** A read receipt. Its file is kept in IndexedDB and the rest in localStorage, so it survives a reload. */
export type HeldReceipt = {
  read: ReadReceipt;
  /** The file as an object URL, for the panel. */
  url: string;
  file: File;
  /**
   * Per line: the product it went onto the sheet as, "" while it waits for one, SKIP when left out, ALCOHOL_FREE when
   * it is not stocked but is on the utlägg.
   */
  chosen: string[];
};

/** A line left off the sheet: an option of its own, so "no product" is a choice and not a forgotten one. */
export const SKIP = "skip";
/**
 * A line of something alcohol-free (lib/stock/alcohol-free.ts): not stocked, so never a product, but paid for on the
 * receipt, so on the utlägg as a row of its own. Marked as read where the name says so, and by hand.
 */
export const ALCOHOL_FREE = "alcoholFree";

/**
 * Each line's product as read, at most one line per product: a product is one row on the sheet and one receipt line
 * beside it. The surest claims go first (an article number, then a name learnt before, then a guess by name), and a
 * line whose product is already taken waits for a person.
 */
export function onePerProduct(
  matches: { productId: string | null; by: "id" | "known" | "name" | null }[],
): string[] {
  const rank = { id: 0, known: 1, name: 2 } as const;
  const order = matches
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (a.m.by ? rank[a.m.by] : 3) - (b.m.by ? rank[b.m.by] : 3) || a.i - b.i);
  const chosen = matches.map(() => "");
  const taken = new Set<string>();
  for (const { m, i } of order) {
    if (!m.productId || taken.has(m.productId)) continue;
    taken.add(m.productId);
    chosen[i] = m.productId;
  }
  return chosen;
}

/** Its own key per screen and per stock: a draft holds product ids, and the two stocks share none. */
export const deliveryDraftKey = (stock: string) => `stock:delivery:draft:${stock}`;

/** Put products on the delivery sheet from another screen, `n` of each, into its draft. Throws where the browser refuses storage. `day` is for a sheet with nothing on it. */
export function addToDeliveryDraft(stock: string, lines: { id: string; n: number }[], day: string) {
  const key = deliveryDraftKey(stock);
  const raw = window.localStorage.getItem(key);
  const d: Draft = raw
    ? (JSON.parse(raw) as Draft)
    : { rows: [], typed: {}, occurredAt: day, note: "", paidWith: null };
  // An empty sheet takes the day of what is put on it.
  if (d.rows.length === 0) d.occurredAt = day;
  for (const { id, n } of lines) {
    if (!d.rows.includes(id)) d.rows.push(id);
    d.typed[id] = String(n);
  }
  window.localStorage.setItem(key, JSON.stringify(d));
}

/** A return's draft, apart from the delivery's: the same products, the other way. */
export const returnDraftKey = (stock: string) => `stock:return:draft:${stock}`;
