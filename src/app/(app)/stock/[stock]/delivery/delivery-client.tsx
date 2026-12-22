"use client";

// A delivery as a sheet: one row per product and how many came in, for a pallet of many products (the per-product form is in product-actions.tsx).
// Same vocabulary as the event sheet (stock/events/[id]/event-client.tsx) with two columns, since everything bought arrives sealed:
// the route refuses a delivery that moved a rung (`entryFault`, "purchaseArrivesSealed").
// Unlike the event sheet nothing is booked until Spara, since a pallet is checked against its receipt first. The draft is kept in the browser (see `Draft`).
//
// A receipt read here stays in the receipt panel beside the sheet, so the rows are checked against it where they are
// typed. Its lines go straight onto the sheet. A line with no product waits above the rows for one. Where the stock
// keeps its purchases on the stock accounts, Spara can also open the utlägg the purchase is paid back on, with the
// receipt attached and the deliveries pointing at it (docs/stock.md, section 12).
import { useStock } from "@/components/stock/stock-context";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Button, PlainButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { DateInput, Field, FieldGroup, Input } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import {
  IconAlert,
  IconCheck,
  IconInvoice,
  IconPlus,
  IconScan,
  IconUpload,
  IconX,
} from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { optionCard } from "@/components/ui/option-card";
import { PaymentIcon } from "@/components/ui/payment-tag";
import { ReceiptPanelSource, usePickReceipt } from "@/components/receipt/receipt-panel";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { useConfirm } from "@/components/confirm-dialog";
import { useLocalDraft } from "@/lib/ui/use-local-draft";
import { useProductScan } from "@/components/stock/use-product-scan";
import { tagsInUse } from "@/lib/stock/tags";
import { isExpression, isQuantityInput, quantity } from "@/lib/stock/quantity";
import { abvOf, foldName, volumeOf } from "@/lib/stock/receipt";
import { looksAlcoholFree } from "@/lib/stock/alcohol-free";
import { ProductDialog, type ProductSeed } from "../product-dialog";
import { useGridFocus, useSeekFocus } from "@/lib/ui/use-grid-focus";
import type { StockLevelDto } from "@/lib/data/stock";
import type { CreateStockEntry } from "@/lib/api/schemas/stock";
import { usePhone } from "@/lib/ui/media";
import { cn } from "@/lib/ui/utils";
import { formatOreKr } from "@/lib/ui/format";
import { seriesColor } from "@/lib/ui/chart-colors";
import { displayableFile } from "@/lib/ui/heic";
import { dropKeptFiles, keepFile, readKeptFiles } from "@/lib/ui/kept-file";
import type { ViewerMark } from "@/components/receipt/receipt-viewer";
import type { ReadReceipt } from "@/app/api/stock/receipt/route";
import { ReadingStatus } from "@/components/receipt/reading-status";
import { readSteps } from "@/lib/ui/read-steps";
import type { ReadStep, TimedStep } from "@/lib/receipt-read-steps";

/** How the purchase was paid, and so which utlägg Spara opens. NONE: a supplier invoice, or an utlägg already made. */
type PaidWith = "REIMBURSEMENT" | "CARD" | "NONE";

/**
 * Which sheet this is: a delivery in from the seller (PURCHASE, /delivery), or goods back to it for a refund
 * (SUPPLIER_RETURN, /return). A return's utlägg is a card utlägg with a negative amount, matched against the refund
 * coming into the bank. A refund to a member's own card is not offered: the money went back to them, so there is
 * nothing for the section to claim.
 */
export type Direction = "in" | "return";

/** The sheet as it stands, unsent, stored as one object in localStorage (lib/ui/use-local-draft.ts). Quantities are the typed text (`24*10+30`), not resolved numbers. */
type Draft = {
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
};

/**
 * The utlägg's rows. Alcohol is accounted for apart by its group (öl, övrig jästdryck, vin, spritdryck,
 * alkoholdrycksliknande preparat), so the utlägg has one row per group bought, each with its own cost centre and
 * comment. ALCOHOL_FREE is the receipt's alcohol-free lines, which are not on the stock. OTHER is what has no group
 * (the café's wares). In the order the restaurangrapport lists them.
 */
const SPLIT_KEYS = [
  "OL",
  "OVRIG_JASTDRYCK",
  "VIN",
  "SPRITDRYCK",
  "ALKOHOLDRYCKSLIKNANDE",
  "ALCOHOL_FREE",
  "OTHER",
] as const;
type SplitKey = (typeof SPLIT_KEYS)[number];

/** The cost centre last chosen for each group, kept per stock so the next delivery starts with them. */
const splitMemoryKey = (stock: string) => `stock:split:${stock}`;

/** A read receipt, held in memory only (a file does not fit in the draft): a reload keeps the rows and loses this. */
type HeldReceipt = {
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
const SKIP = "skip";
/**
 * A line of something alcohol-free (lib/stock/alcohol-free.ts): not stocked, so never a product, but paid for on the
 * receipt, so on the utlägg as a row of its own. Marked as read where the name says so, and by hand.
 */
const ALCOHOL_FREE = "alcoholFree";

/**
 * Each line's product as read, at most one line per product: a product is one row on the sheet and one receipt line
 * beside it. The surest claims go first (an article number, then a name learnt before, then a guess by name), and a
 * line whose product is already taken waits for a person.
 */
function onePerProduct(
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

/** Its own key, so a draft cannot be read back onto a different screen. */
/** Per stock: a draft holds product ids, and the two stocks share none. */
export const deliveryDraftKey = (stock: string) => `stock:delivery:draft:${stock}`;
/** The date's mark on the receipt, and its field's: a key no product or line can have (those are ids and `line:i`). */
const DATE_KEY = "date";
/** Ink, which none of the lines' colours is (lib/ui/chart-colors has a pink), so the date never reads as a product. */
const DATE_COLOUR = "var(--color-foreground)";

/** A return's draft, apart from the delivery's: the same products, the other way. */
const returnDraftKey = (stock: string) => `stock:return:draft:${stock}`;

export default function DeliveryClient({
  direction,
  products,
  today,
  makesExpense,
  holdsCard,
  costCenters,
}: {
  direction: Direction;
  products: StockLevelDto[];
  /** Today in Stockholm, decided by the server. See the page. */
  today: string;
  /** Whether Spara can open the purchase's utlägg (see the page). */
  makesExpense: boolean;
  /** Whether a purchase on the section's card can be chosen: only by somebody who holds one. */
  holdsCard: boolean;
  /** The active cost centres, for the utlägg's rows. */
  costCenters: { code: string; name: string }[];
}) {
  const t = useTranslations("stock");
  const tErr = useTranslations("errors");
  const tPay = useTranslations("common.payment");
  const { href, stock } = useStock();
  const router = useRouter();
  const notify = useNotify();
  const confirm = useConfirm();
  const pickReceipt = usePickReceipt();
  const phone = usePhone();
  const { mutate } = useMutation();
  const [saving, setSaving] = useState(false);

  const returning = direction === "return";
  const draftKey = returning ? returnDraftKey(stock) : deliveryDraftKey(stock);
  const [draft, setDraft, clearDraft] = useLocalDraft<Draft>(draftKey, {
    rows: [],
    typed: {},
    occurredAt: today,
    note: "",
    paidWith: null,
  });
  const { rows, typed, occurredAt, note } = draft;
  // The cards shown. A return is refunded to the card it was bought on, so it has no Eget utlägg. The card is shown
  // muted to somebody without one, who cannot make a card utlägg.
  const payChoices: PaidWith[] = !makesExpense
    ? []
    : returning
      ? ["CARD", "NONE"]
      : ["REIMBURSEMENT", "CARD", "NONE"];
  const payable = (p: PaidWith) => p !== "CARD" || holdsCard;
  // What was chosen, if it can be, else the first that can. NONE when nothing can.
  const paidWith: PaidWith =
    draft.paidWith && payChoices.includes(draft.paidWith) && payable(draft.paidWith)
      ? draft.paidWith
      : (payChoices.find(payable) ?? "NONE");
  const setRows = (next: (prev: string[]) => string[]) =>
    setDraft((d) => ({ ...d, rows: next(d.rows) }));
  const setTyped = (next: (prev: Record<string, string>) => Record<string, string>) =>
    setDraft((d) => ({ ...d, typed: next(d.typed) }));
  const setOccurredAt = (v: string) => setDraft((d) => ({ ...d, occurredAt: v }));
  const setNote = (v: string) => setDraft((d) => ({ ...d, note: v }));

  const [focusKey, setFocusKey] = useState<string | null>(null);
  /** A product just added, waiting for the caret. */
  const [seeking, setSeeking] = useState<string | null>(null);

  /** Every cell's input, so the keyboard can move between them. */
  // The caret's own layer, shared with the stocktake sheet.
  const { focusCell, register, handleKey } = useGridFocus();

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // ── What a cell says ──
  // `number` is what would be written, `display` what is on screen: a cell shows its working while focused and the answer otherwise (lib/stock/quantity.ts).
  const number = (id: string): number => {
    const text = typed[id];
    if (text === undefined || text.trim() === "") return 0;
    const q = quantity(text);
    return q.ok ? q.value : 0;
  };

  const display = (id: string): string => {
    const raw = typed[id];
    if (raw === undefined) return "";
    if (focusKey === id) return raw;
    if (raw.trim() === "") return "";
    const q = quantity(raw);
    // A sum that does not add up yet stays as typed.
    return q.ok ? String(q.value) : raw;
  };

  const type = (id: string, text: string) => {
    if (!isQuantityInput(text)) return;
    setTyped((prev) => ({ ...prev, [id]: text }));
  };

  // ── The receipt ──
  // The PDF or photo goes to our own server (api/stock/receipt), which reads its lines and matches them to products.
  // Matched lines are added to the sheet at once (a sum, so a count typed by hand keeps it). Prices and learnt names
  // are only written to the products at Spara, so a receipt read and thrown away changes nothing.
  const [reading, setReading] = useState(false);
  // How the reading went, step by step, for the line over the sheet (components/receipt/reading-status.tsx).
  const [readLog, setReadLog] = useState<{
    steps: TimedStep[];
    state: "loading" | "failed" | "read";
  }>();
  /** A file is being dragged over the empty sheet's drop zone. */
  const [dropping, setDropping] = useState(false);
  const [receipt, setReceipt] = useState<HeldReceipt | null>(null);

  // The receipt survives a reload, as the sheet's draft does: the file in IndexedDB (lib/ui/kept-file.ts, a photo is
  // too big for localStorage), what was read and chosen in localStorage beside the draft. Kept for a day, then let go.
  const keptKey = `${draftKey}:receipt`;
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    void (async () => {
      let kept: { read: ReadReceipt; chosen: string[] } | null = null;
      try {
        kept = JSON.parse(localStorage.getItem(keptKey) ?? "null");
      } catch {
        kept = null;
      }
      if (!kept?.read || !Array.isArray(kept.chosen)) return;
      const file = (await readKeptFiles(draftKey))[0]?.file;
      if (!file) {
        localStorage.removeItem(keptKey);
        return;
      }
      const shown = await displayableFile(file);
      setReceipt(
        (now) =>
          now ?? { read: kept.read, url: URL.createObjectURL(shown), file, chosen: kept.chosen },
      );
    })();
  }, [draftKey, keptKey]);
  // What was chosen changes line by line: written each time, so a reload comes back to the same choices.
  useEffect(() => {
    if (!receipt) return;
    try {
      localStorage.setItem(keptKey, JSON.stringify({ read: receipt.read, chosen: receipt.chosen }));
    } catch {
      // Full or refused: the cost is reading the receipt again after a reload.
    }
  }, [receipt, keptKey]);

  function forgetReceipt() {
    if (receipt) URL.revokeObjectURL(receipt.url);
    setReceipt(null);
    localStorage.removeItem(keptKey);
    void dropKeptFiles(draftKey);
  }

  /** A receipt line's count onto (or, negative, off) a product's row. A row brought to nothing leaves the sheet. */
  function addCount(id: string, qty: number) {
    setDraft((d) => {
      const was = d.typed[id]?.trim();
      const text = was ? `${was}${qty < 0 ? "-" : "+"}${Math.abs(qty)}` : String(qty);
      const left = quantity(text);
      if (qty < 0 && left.ok && left.value === 0) {
        const typed = { ...d.typed };
        delete typed[id];
        return { ...d, rows: d.rows.filter((r) => r !== id), typed };
      }
      return {
        ...d,
        rows: d.rows.includes(id) ? d.rows : [...d.rows, id],
        typed: { ...d.typed, [id]: text },
      };
    });
  }

  async function readReceipt(file: File) {
    const form = new FormData();
    form.append("file", file);
    setReading(true);
    const started = performance.now();
    setReadLog({
      steps: [{ step: "upload", sent: 0, total: file.size, at: started }],
      state: "loading",
    });
    const step = (st: ReadStep) =>
      setReadLog((l) => l && { ...l, steps: [...l.steps, { ...st, at: performance.now() }] });
    try {
      let read: ReadReceipt;
      try {
        const res = await fetch(`/api/stock/receipt?stock=${stock}&progress=1`, {
          method: "POST",
          body: form,
        });
        // Refused before it was read (too large, no access): the usual error answer, not a stream.
        if (!res.headers.get("content-type")?.startsWith("application/x-ndjson")) {
          const code = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
          throw new Error(code ?? "failed");
        }
        // The server has the file: the first step says sent, the rest come as it reads.
        setReadLog(
          (l) =>
            l && {
              ...l,
              steps: l.steps.map((st) => (st.step === "upload" ? { ...st, sent: st.total } : st)),
            },
        );
        read = await readSteps<ReadReceipt>(res, step);
      } catch (e) {
        const code = e instanceof Error ? e.message : "failed";
        setReadLog((l) => l && { ...l, state: "failed" });
        notify.error(tErr.has(code) ? tErr(code) : t("receipt.failed"));
        return;
      }
      setReadLog((l) => l && { ...l, state: "read" });
      // A sale goes onto a delivery, a return onto a return. One the other way is sent to its own sheet, since it
      // would be booked as the wrong kind here.
      const way: Direction | null =
        read.kind === "sale" ? "in" : read.kind === "return" ? "return" : null;
      if (way && way !== direction) {
        notify.error(way === "return" ? t("receipt.returnOnDelivery") : t("receipt.saleOnReturn"), {
          action: {
            label: way === "return" ? t("supplierReturnSheet.open") : t("delivery.open"),
            href: href(way === "return" ? "/return" : "/delivery"),
          },
        });
        return;
      }
      forgetReceipt();
      const chosen = way
        ? onePerProduct(
            read.matches.map((m, i) =>
              looksAlcoholFree(read.lines[i]!.name) ? { productId: null, by: null } : m,
            ),
          ).map((c, i) => (looksAlcoholFree(read.lines[i]!.name) ? ALCOHOL_FREE : c))
        : read.matches.map(() => SKIP);
      // Shown as a JPEG when it is an iPhone HEIC, which only Safari draws. The original is what is read and what the
      // utlägg gets: the server makes its own JPEG from it, at full size.
      const shown = await displayableFile(file);
      setReceipt({ read, url: URL.createObjectURL(shown), file, chosen });
      // After the old one is let go (forgetReceipt above), so that clearing it cannot land after this is kept.
      void dropKeptFiles(draftKey).then(() => keepFile(draftKey, "receipt", file));
      if (!way) return;
      read.lines.forEach((line, i) => {
        if (chosen[i] && byId.has(chosen[i]!)) addCount(chosen[i]!, line.qty);
      });
      if (read.date) setOccurredAt(read.date);
    } finally {
      setReading(false);
    }
  }

  /** A waiting line given its product (onto the sheet) or skipped. */
  function choose(i: number, value: string, created = false) {
    if (!receipt) return;
    setReceipt((r) => r && { ...r, chosen: r.chosen.map((c, j) => (j === i ? value : c)) });
    // A product just made is not among `products` until the page refreshes, which the form's save starts. Its row
    // waits in the draft until then.
    if (value !== SKIP && (created || byId.has(value))) addCount(value, receipt.read.lines[i]!.qty);
  }

  /** A waiting line whose product is being made, with what the form starts from. */
  const [creating, setCreating] = useState<{ line: number; seed: ProductSeed } | null>(null);

  /** The product form, filled in from a receipt line: its name (or what was typed), strength, size, price and number. */
  function createFor(i: number, typed?: string) {
    const line = receipt!.read.lines[i]!;
    setCreating({
      line: i,
      seed: {
        name: typed?.trim() || line.name,
        abv: abvOf(line.name),
        volumeMl: volumeOf(line.name),
        priceOre: line.consistent ? line.priceOre : undefined,
        depositOre: line.depositOre,
        systembolagetId: line.systembolagetId,
        receiptName: line.name || undefined,
      },
    });
  }

  /** A line put on the wrong product: off its row and back to waiting. */
  function unchoose(i: number) {
    if (!receipt) return;
    const was = receipt.chosen[i]!;
    setReceipt({ ...receipt, chosen: receipt.chosen.map((c, j) => (j === i ? "" : c)) });
    if (byId.has(was)) addCount(was, -receipt.read.lines[i]!.qty);
  }

  /** The receipt's lines on a row. */
  const linesOn = (id: string): number[] =>
    receipt ? receipt.chosen.flatMap((c, i) => (c === id ? [i] : [])) : [];

  /** Nothing on the sheet yet, and no receipt read: the sheet shows how it fills. */
  const empty = rows.length === 0 && !receipt;

  const waiting = receipt ? receipt.chosen.flatMap((c, i) => (c === "" ? [i] : [])) : [];

  /** The receipt's price for a row's product with its pant, from a line that adds up. A misread price is not taken. */
  const receiptPrice = (id: string): { costPriceOre: number; depositOre: number } | null => {
    const line = linesOn(id)
      .map((i) => receipt!.read.lines[i]!)
      .find((l) => l.consistent);
    return line
      ? { costPriceOre: line.priceOre + line.depositOre, depositOre: line.depositOre }
      : null;
  };

  /**
   * What a row is priced at: the receipt's figure where it has one, else the product's. A return leaves at the
   * product's purchase price (lib/stock/value.ts, supplierReturnOre), so its receipt does not re-price anything.
   */
  const unitPrice = (id: string): number | null =>
    (returning ? null : receiptPrice(id)?.costPriceOre) ?? byId.get(id)?.costPriceOre ?? null;

  // ── What the pallet comes to ──
  // Priced as the route will value it (lib/stock/value.ts): the receipt's prices are on the products before a row is written.
  const totalOre = rows.reduce((sum, id) => sum + (unitPrice(id) ?? 0) * number(id), 0);
  const unpriced = rows.filter((id) => unitPrice(id) == null);
  /** The receipt's total, as a magnitude like the sheet's (a return prints it negative). */
  const receiptTotal =
    receipt && receipt.read.kind !== "none" && receipt.read.totalOre !== undefined
      ? Math.abs(receipt.read.totalOre)
      : undefined;

  // ── Booking ──

  /** The rows that would be written: a product and a positive count. */
  const pending_rows = rows
    .map((id) => ({ id, qty: number(id) }))
    .filter((r) => r.qty > 0 && byId.has(r.id));

  // ── The utlägg's rows ──
  // One per drink group on the sheet, its amount what the group's rows come to (pant included, as in the prices).
  // Each needs a cost centre before Spara makes the utlägg: a row without one would be dropped from the utlägg, and
  // with it the group's amount. The last choice per group is remembered for the next delivery.
  // Kept as a draft is (lib/ui/use-local-draft.ts), and never cleared: it is the next delivery's start.
  const [remembered, setRemembered] = useLocalDraft<Partial<Record<SplitKey, string>>>(
    splitMemoryKey(stock),
    {},
  );
  /** The receipt's alcohol-free lines, and what they come to with their pant: on the utlägg, not on the stock. */
  const freeLines = receipt
    ? receipt.chosen.flatMap((c, i) => (c === ALCOHOL_FREE ? [i] : []))
    : [];
  const lineOre = (i: number) => {
    const l = receipt!.read.lines[i]!;
    return Math.abs(l.sumOre) + l.qty * l.depositOre;
  };
  const freeOre = freeLines.reduce((sum, i) => sum + lineOre(i), 0);
  const groups = SPLIT_KEYS.map((key) => {
    const onSheet = pending_rows.filter((r) => (byId.get(r.id)?.category ?? "OTHER") === key);
    const amount =
      key === "ALCOHOL_FREE"
        ? freeOre
        : onSheet.reduce((sum, r) => sum + (unitPrice(r.id) ?? 0) * r.qty, 0);
    const chosen = draft.split?.[key];
    return {
      key,
      amount,
      count: key === "ALCOHOL_FREE" ? freeLines.length : onSheet.length,
      code: chosen?.code ?? remembered[key] ?? "",
      comment: chosen?.comment ?? "",
    };
  }).filter((g) => g.count > 0);
  const makingExpense = paidWith !== "NONE";
  const splitLabel = (key: SplitKey) =>
    key === "OTHER"
      ? t("delivery.split.other")
      : key === "ALCOHOL_FREE"
        ? t("delivery.split.alcoholFree")
        : t(`category.${key}`);
  /** The utlägg's title, as Spara names it: what it is, and what it was bought for where that is said. */
  const expenseTitle = () => {
    const base = returning
      ? t("delivery.expenseTitleReturn")
      : receipt
        ? t("delivery.expenseTitleReceipt")
        : t("delivery.expenseTitle");
    return note.trim() ? `${base} - ${note.trim()}` : base;
  };
  /** A row's comment on the utlägg: its drink group, so the utlägg and its attest show what was bought of each. */
  const rowComment = (g: { key: SplitKey; comment: string }) => {
    const label = splitLabel(g.key);
    return g.comment.trim() ? `${label} - ${g.comment.trim()}` : label;
  };
  const splitUnpicked = makingExpense ? groups.filter((g) => !g.code).length : 0;
  /** A group's cost centre. Picking one also fills the groups still without, the usual case being one for all. */
  function pickCostCenter(key: SplitKey, code: string) {
    setDraft((d) => {
      const split = { ...d.split };
      for (const g of groups) {
        if (g.key === key) split[g.key] = { code, comment: g.comment };
        else if (!g.code) split[g.key] = { code, comment: g.comment };
      }
      return { ...d, split };
    });
  }
  function setSplitComment(key: SplitKey, comment: string) {
    setDraft((d) => {
      const g = groups.find((x) => x.key === key);
      return { ...d, split: { ...d.split, [key]: { code: g?.code ?? "", comment } } };
    });
  }

  /**
   * The receipt's prices and names onto the products about to be booked, before their rows: a row captures its
   * product's price as it is written. False when a write failed (`mutate` has said what).
   */
  async function learnFromReceipt(): Promise<boolean> {
    if (!receipt) return true;
    const patches = new Map<string, Record<string, unknown>>();
    let priced = 0;
    for (const { id } of pending_rows) {
      const product = byId.get(id)!;
      const price = returning ? null : receiptPrice(id);
      if (price && price.costPriceOre !== product.costPriceOre) {
        patches.set(id, { ...price });
        priced++;
      }
      // Learnt unless the article number found it (it will again) or the name is known already.
      const names = [...product.receiptNames];
      for (const i of linesOn(id)) {
        const line = receipt.read.lines[i]!;
        if (line.systembolagetId || !line.name) continue;
        if (!names.some((n) => foldName(n) === foldName(line.name))) names.push(line.name);
      }
      if (names.length > product.receiptNames.length) {
        patches.set(id, { ...patches.get(id), receiptNames: names });
      }
    }
    for (const [id, body] of patches) {
      const ok = await mutate(`/api/stock/products/${id}`, {
        key: `receipt-${id}`,
        method: "PATCH",
        body,
        refresh: false,
        error: t("receipt.saveFailed"),
      });
      if (!ok) return false;
    }
    if (priced > 0) notify.success(t("receipt.pricesUpdated", { count: priced }));
    return true;
  }

  /**
   * The purchase's utlägg, as a draft of the person saving: the receipt attached, the day and the amount filled in
   * (the receipt's total, else the sheet's). Its cost centre and the sending for attest are theirs, on the utlägg.
   */
  async function openExpense(): Promise<string | null> {
    const title = expenseTitle();
    const made = await mutate<{ id: string }>("/api/expenses", {
      key: "expense",
      method: "POST",
      body: { paymentType: paidWith, title },
      refresh: false,
      error: t("delivery.expenseFailed"),
    });
    if (!made) return null;
    // Neither of these stops the delivery: the draft is there and can be finished by hand.
    if (receipt) {
      const form = new FormData();
      form.append("file", receipt.file);
      await mutate(`/api/expenses/${made.id}/receipts`, {
        key: "expense-receipt",
        method: "POST",
        body: form,
        refresh: false,
        error: t("delivery.expenseReceiptFailed"),
      });
    }
    await mutate(`/api/expenses/${made.id}`, {
      key: "expense-fields",
      method: "PATCH",
      // Negative for a return: money back to the card (lib/domain/matching.ts matches it to the incoming row).
      body: {
        purchaseDate: occurredAt,
        grossAmount: (returning ? -1 : 1) * (receiptTotal ?? totalOre),
        // One row per drink group, named in its comment so the utlägg and its attest show what was bought of each.
        allocations: groups.map((g) => ({
          costCenterCode: g.code,
          amount: (returning ? -1 : 1) * g.amount,
          comment: rowComment(g),
        })),
      },
      refresh: false,
      error: t("delivery.expenseFieldsFailed"),
    });
    return made.id;
  }

  /**
   * Write the whole sheet: the receipt's prices first, then the utlägg if one is made, then one PURCHASE of sealed
   * units per product through the per-product route, sequentially, since each delivery replays that product's log
   * (`replayProduct`). Rows the server refuses stay in the draft, booked ones are removed.
   */
  async function save() {
    if (pending_rows.length === 0 || saving || waiting.length > 0 || splitUnpicked > 0) return;
    setSaving(true);
    const written: string[] = [];
    let expenseId: string | null = null;
    try {
      if (!(await learnFromReceipt())) return;
      if (paidWith !== "NONE") {
        expenseId = await openExpense();
        if (!expenseId) return;
        setRemembered((r) => ({ ...r, ...Object.fromEntries(groups.map((g) => [g.key, g.code])) }));
      }
      for (const row of pending_rows) {
        const body: CreateStockEntry = {
          productId: row.id,
          kind: returning ? "SUPPLIER_RETURN" : "PURCHASE",
          occurredAt,
          // A return is taken off the shelf, so negative. The route refuses more than is there.
          units: returning ? -row.qty : row.qty,
          expenseId,
          note: note.trim() || undefined,
        };
        const made = await mutate<{ id: string }>("/api/stock/entries", {
          key: "save",
          method: "POST",
          body,
          refresh: false,
          error: t("delivery.failed"),
        });
        // `mutate` has already said what went wrong. Stop: whatever refused this row will likely refuse the next.
        if (!made) break;
        written.push(row.id);
      }
    } finally {
      setSaving(false);
    }

    const expenseLink = expenseId
      ? { label: t("delivery.openExpense"), href: `/expenses/${expenseId}` }
      : undefined;
    if (written.length === 0) {
      if (expenseLink) notify.info(t("delivery.expenseWithoutRows"), { action: expenseLink });
      return;
    }

    const done = new Set(written);
    setDraft((d) => ({
      ...d,
      rows: d.rows.filter((id) => !done.has(id)),
      typed: Object.fromEntries(Object.entries(d.typed).filter(([id]) => !done.has(id))),
    }));
    const all = written.length === pending_rows.length;
    if (all) forgetReceipt();
    if (expenseId && all) {
      // The utlägg is the next thing to do: its cost centre, then sending it for attest.
      notify.success(t("delivery.savedWithExpense", { count: written.length }));
      router.push(`/expenses/${expenseId}`);
      return;
    }
    notify.success(t("delivery.saved", { count: written.length }), { action: expenseLink });
    // Only now: the shelf figures and product list are out of date once something is written.
    router.refresh();
  }

  /** Throw the whole sheet away. Asked first, since the draft is the only copy. */
  async function discard() {
    const ok = await confirm({
      title: t("delivery.discardTitle"),
      message: t("delivery.discardMessage", { count: pending_rows.length }),
      confirmLabel: t("delivery.discard"),
      tone: "danger",
    });
    if (!ok) return;
    clearDraft();
    forgetReceipt();
  }

  /** Take a product off the sheet. Nothing is written yet, so this only forgets what was typed. Its receipt lines go back to waiting. */
  function drop(id: string) {
    setDraft((d) => {
      const typed = { ...d.typed };
      delete typed[id];
      return { ...d, rows: d.rows.filter((row) => row !== id), typed };
    });
    if (receipt && receipt.chosen.includes(id)) {
      setReceipt({ ...receipt, chosen: receipt.chosen.map((c) => (c === id ? "" : c)) });
    }
  }

  function add(id: string) {
    if (!byId.has(id)) return;
    setRows((prev) => (prev.includes(id) ? prev : [...prev, id]));
    // Straight into the box.
    setSeeking(id);
  }

  // Scanning a barcode onto the sheet and inventing a product, shared with the stocktake event.
  const { scan, invent, overlay } = useProductScan({
    unknownError: t("scan.unknown"),
    knownTags: tagsInUse(products),
    onScanned: (id) => add(id),
  });

  // ── Walking the sheet ──
  // Enter down a column of counts, rather than the browser's tab order through each row's link and remove button (lib/ui/grid-nav.ts).
  const grid: (string | null)[][] = rows.map((id) => [id]);

  // The row may appear after the add, and again when a just-created product arrives (lib/ui/use-grid-focus.ts).
  useSeekFocus(seeking, () => setSeeking(null), focusCell, [products, rows]);

  // One column, so left/right stay with the text.
  const onCellKey = (e: React.KeyboardEvent<HTMLInputElement>, id: string) =>
    handleKey(e, id, grid, { onEscape: (k) => setTyped((prev) => ({ ...prev, [k]: "" })) });

  // ── A cell ──
  // A function returning an input, not a component: one declared here is a new type each render and would drop focus on the first keystroke.
  function cellFor(product: StockLevelDto) {
    const id = product.id;
    const raw = typed[id];
    const changed = raw !== undefined && number(id) > 0;
    const working = raw !== undefined && focusKey !== id && isExpression(raw);
    return (
      <input
        ref={register(id)}
        inputMode="numeric"
        className={cn(
          "absolute inset-0 block size-full bg-transparent px-2 text-center text-sm tabular-nums placeholder:text-muted focus-inset",
          changed ? "bg-warning-soft/60 font-medium" : working && "bg-accent-soft/40",
        )}
        value={display(id)}
        title={working ? raw : undefined}
        placeholder="0"
        // Arriving seeds the cell with what it says, so correcting 200 to 20 is an edit.
        onFocus={(e) => {
          setFocusKey(id);
          setTyped((prev) => (prev[id] === undefined ? { ...prev, [id]: "" } : prev));
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => type(id, e.target.value)}
        onBlur={() => setFocusKey((k) => (k === id ? null : k))}
        onKeyDown={(e) => onCellKey(e, id)}
        aria-label={`${product.name} - ${t(returning ? "delivery.col.out" : "delivery.col.in")}`}
      />
    );
  }

  /** Under a row's name: the receipt lines it came from, to compare with the receipt in the panel. */
  function receiptNotes(id: string) {
    const lines = linesOn(id);
    if (lines.length === 0) return null;
    return (
      <ul className="mt-0.5 space-y-0.5">
        {lines.map((i) => {
          const line = receipt!.read.lines[i]!;
          const guess = receipt!.read.matches[i]!.by === "name";
          return (
            <li key={i} className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
              {!line.consistent && (
                <span title={t("receipt.inconsistent")} className="shrink-0 text-warning">
                  <IconAlert className="size-3.5" />
                  <span className="sr-only">{t("receipt.inconsistent")}</span>
                </span>
              )}
              {/* The name only: the count and the price are in the row's own columns. A line that does not add up
                  shows its figures too, since those are what to check against the receipt. */}
              <span className="min-w-0 truncate">
                {t("receipt.from", { name: line.name || t("receipt.noName") })}
                {!line.consistent &&
                  `, ${t("receipt.qtyAt", {
                    qty: line.qty,
                    price: formatOreKr(line.priceOre, { decimals: 2 }),
                  })}`}
              </span>
              {guess && <span className="shrink-0 text-warning">{t("receipt.guessShort")}</span>}
              <PlainButton
                onClick={() => unchoose(i)}
                className="shrink-0 link"
                aria-label={t("receipt.wrongProductFor", { name: line.name })}
              >
                {t("receipt.wrongProduct")}
              </PlainButton>
            </li>
          );
        })}
      </ul>
    );
  }

  const headerCell = "px-2 py-2.5 text-center font-medium";
  const productOptions = useMemo(
    () => products.map((p) => ({ value: p.id, label: p.name })),
    [products],
  );

  // One status beside the total: why Spara waits, or how many rows it books.
  const saveStatus =
    waiting.length > 0
      ? t("receipt.unmatched", { count: waiting.length })
      : splitUnpicked > 0
        ? t("delivery.split.unpicked", { count: splitUnpicked })
        : pending_rows.length > 0
          ? t("delivery.rowCount", { count: pending_rows.length })
          : null;
  const saveLabel =
    paidWith === "NONE"
      ? returning
        ? t("delivery.saveReturn")
        : t("delivery.save")
      : t("delivery.saveWithExpense");
  /** The total, the status and the buttons: the closing card's foot on a wide page, a sticky bar under the sheet otherwise. */
  const saveBar = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <span className="flex items-baseline gap-2">
          <span className="text-xs text-muted">{t("delivery.total")}</span>
          <span className="text-lg font-semibold tabular-nums">
            {formatOreKr(totalOre, { decimals: 2 })}
          </span>
        </span>
        {saveStatus && <div className="text-xs text-muted">{saveStatus}</div>}
      </div>
      <div className="flex items-center gap-2">
        {pending_rows.length > 0 && (
          <Button variant="secondary" onClick={discard} disabled={saving}>
            {t("delivery.discard")}
          </Button>
        )}
        <Button
          onClick={save}
          disabled={pending_rows.length === 0 || waiting.length > 0 || splitUnpicked > 0}
          loading={saving}
        >
          <IconCheck className="size-4" />
          {saveLabel}
        </Button>
      </div>
    </div>
  );

  // The cards that can be chosen. A card is not offered to somebody who holds none (as in the utlägg wizard). A
  // return by such a person has only Inget utlägg left, said in a line rather than a card with nothing beside it.
  const payCards = payChoices.filter(payable);
  const paySection =
    payCards.length > 1 ? (
      // Cards as in the utlägg wizard (expenses/new): the same marks, so the utlägg it makes reads as the same thing.
      <FieldGroup label={t("delivery.paidWith")}>
        <div className="@container">
          <div className="grid gap-2 @xl:auto-cols-fr @xl:grid-flow-col">
            {payCards.map((p) => (
              <PlainButton
                key={p}
                onClick={() => setDraft((d) => ({ ...d, paidWith: p }))}
                className={optionCard(paidWith === p)}
                aria-pressed={paidWith === p}
              >
                <span className="flex items-start gap-2">
                  {p === "NONE" ? (
                    <IconInvoice className="mt-0.5 size-4 shrink-0 text-muted" />
                  ) : (
                    <PaymentIcon type={p} className="mt-0.5 size-4 shrink-0" />
                  )}
                  <span className="min-w-0 text-sm font-medium">
                    {p === "NONE" ? t("delivery.paidNone") : tPay(`${p}.label`)}
                  </span>
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  {t(`delivery.payHint.${returning && p === "CARD" ? "return" : p}`)}
                </span>
              </PlainButton>
            ))}
          </div>
        </div>
      </FieldGroup>
    ) : returning && makesExpense && !holdsCard ? (
      <Notice tone="info">{t("delivery.payHint.returnNoCard")}</Notice>
    ) : null;

  const ccOptions = costCenters.map((c) => ({
    value: c.code,
    label: `${c.code} - ${c.name}`,
    short: c.code,
  }));
  // The utlägg's rows, laid out as the sheet's tables are. Only when Spara makes an utlägg.
  const splitSection =
    makingExpense && groups.length > 0 ? (
      <FieldGroup label={t("delivery.split.title")}>
        <div className="overflow-hidden rounded-control border border-border">
          <table className="w-full table-fixed border-collapse text-sm">
            <thead>
              <tr className="divide-x divide-border border-b border-border bg-surface text-xs text-muted">
                {/* The row's name, then the columns in the order of every other allocation (allocation-editor.tsx):
                    cost centre, comment, amount. */}
                <th className={cn(headerCell, "w-[22%] text-left")}>{t("delivery.split.group")}</th>
                <th className={cn(headerCell, "w-[30%] text-left")}>
                  {t("delivery.split.costCenter")}
                </th>
                <th className={cn(headerCell, "text-left")}>{t("delivery.split.comment")}</th>
                <th className={cn(headerCell, "w-[18%] text-right")}>{t("delivery.col.sum")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-divider">
              {groups.map((g) => {
                const label = splitLabel(g.key);
                return (
                  <tr key={g.key} className="divide-x divide-border">
                    <td className="truncate px-2 py-1.5 align-middle">{label}</td>
                    <td className="p-0 align-middle">
                      <Combobox
                        size="sm"
                        variant="cell"
                        options={ccOptions}
                        value={g.code}
                        onChange={(v) => pickCostCenter(g.key, v)}
                        placeholder={t("delivery.split.pick")}
                        searchPlaceholder={t("delivery.split.search")}
                        aria-label={t("delivery.split.costCenterFor", { group: label })}
                      />
                    </td>
                    <td className="p-0 align-middle">
                      <input
                        type="text"
                        value={g.comment}
                        onChange={(e) => setSplitComment(g.key, e.target.value)}
                        aria-label={t("delivery.split.commentFor", { group: label })}
                        className="block h-9 w-full bg-transparent px-2 text-sm focus-inset"
                      />
                    </td>
                    <td className="px-2 py-1.5 text-right align-middle tabular-nums">
                      {formatOreKr(g.amount, { decimals: 2 })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </FieldGroup>
    ) : null;

  // The receipt's total beside the sheet's: the check that every line made it, at the right price.
  const receiptCheck =
    receipt === null ? null : receipt.read.kind === "none" ? (
      <Notice tone="warning">{t("receipt.noLines")}</Notice>
    ) : receiptTotal === undefined ? (
      <Notice tone="warning">{t("receipt.noTotal")}</Notice>
    ) : receiptTotal === totalOre + freeOre ? (
      <p className="flex items-center gap-1.5 text-sm text-success">
        <IconCheck className="size-4 shrink-0" />
        {t("receipt.matchesSheet", { total: formatOreKr(receiptTotal, { decimals: 2 }) })}
      </p>
    ) : (
      <Notice tone="warning">
        {t("receipt.differsFromSheet", {
          total: formatOreKr(receiptTotal, { decimals: 2 }),
          diff: formatOreKr(Math.abs(receiptTotal - totalOre - freeOre), { decimals: 2 }),
        })}
      </Notice>
    );

  // ── Which row is which line ──
  // Each receipt line gets a colour by its place on the receipt, so two lines one after the other never share one. A
  // sheet row takes the colour of its first line (a product on several lines is one colour), and a waiting line shows
  // its own beside it. The lines are marked in their colour on the receipt, so the two can be read against each
  // other. Pointing at a row (or a waiting line) picks its marks out. Lines skipped, and lines the reader could not
  // place, are not marked.
  const lineColour = (i: number): string => {
    const id = receipt?.chosen[i];
    return seriesColor(id && id !== SKIP && id !== ALCOHOL_FREE ? receipt!.chosen.indexOf(id) : i);
  };
  const colourOf = (id: string): string | null => {
    const first = receipt ? receipt.chosen.indexOf(id) : -1;
    return first < 0 ? null : seriesColor(first);
  };
  const [pointed, setPointed] = useState<string | null>(null);
  const waitKey = (i: number) => `line:${i}`;
  /**
   * Pointing at a line on the receipt picks out its row (scrolled to, if it is out of sight) and its marks. The rows
   * carry a scroll margin (`scroll-my-24`), so one scrolled to stops clear of the edge and of the bar stuck to the
   * bottom, with its neighbours in sight.
   */
  const hoverLine = (key: string) => (over: boolean) => {
    if (!over) return setPointed((p) => (p === key ? null : p));
    setPointed(key);
    document
      .querySelector(`[data-mark="${key}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  /** A row's own background while it or its lines are pointed at: a wash of its colour, as its marks have. */
  const lit = (key: string, colour: string | null): React.CSSProperties | undefined =>
    pointed === key && colour
      ? { background: `color-mix(in srgb, ${colour} 14%, transparent)` }
      : undefined;
  const marks: ViewerMark[] = receipt
    ? receipt.read.lines.flatMap((_, i) => {
        const box = receipt.read.boxes?.[i];
        const id = receipt.chosen[i]!;
        if (!box || id === SKIP) return [];
        return [
          {
            key: String(i),
            ...box,
            color: lineColour(i),
            strong:
              pointed !== null && pointed === (id === "" || id === ALCOHOL_FREE ? waitKey(i) : id),
            onHover: hoverLine(id === "" || id === ALCOHOL_FREE ? waitKey(i) : id),
          },
        ];
      })
    : [];
  // Lines among the products with an amount that the reader could not make out as one: marked grey, so what is
  // missing from the sheet can be found and added by hand.
  const missed = receipt?.read.missedBoxes ?? [];
  marks.push(
    ...missed.map((box, i) => ({
      key: `missed:${i}`,
      ...box,
      color: "var(--color-muted)",
    })),
  );
  // Where the date was read, while the date field still holds it: pointing at the field picks it out on the receipt,
  // and pointing at it there lights the field.
  const dateBox =
    receipt && receipt.read.dateBox && receipt.read.date === occurredAt
      ? receipt.read.dateBox
      : null;
  if (dateBox) {
    marks.push({
      key: DATE_KEY,
      ...dateBox,
      color: DATE_COLOUR,
      strong: pointed === DATE_KEY,
      onHover: hoverLine(DATE_KEY),
    });
  }

  const panelDocs = receipt
    ? [
        {
          src: receipt.url,
          mimeType: receipt.file.type || "image/jpeg",
          filename: receipt.file.name,
          marks,
        },
      ]
    : [];

  return (
    <PageShell
      title={returning ? t("supplierReturnSheet.title") : t("delivery.title")}
      back={href()}
      width="wide"
    >
      <ReceiptPanelSource
        documents={panelDocs}
        onFile={(file) => void readReceipt(file)}
        uploading={reading}
        uploadCopy={{
          lead: t("receipt.dropzone"),
          leadShort: t("receipt.read"),
          action: t("receipt.read"),
          addLabel: t("receipt.readAnother"),
          busy: t("receipt.reading"),
          busyHint: t("receipt.readingHint"),
        }}
      />

      {/* A container, not the viewport: the receipt panel takes its share of the width beside the page. In the order
          the work is done: the rows, then what they were bought for and how they were paid, then Spara. Where there is
          room the closing card is beside the rows (sticky). Otherwise it is under them, and the total and Spara ride a
          bar stuck to the bottom while the rows scroll. */}
      {/* How the receipt's reading went, in one line over the sheet, as on an utlägg (components/receipt/reading-status.tsx). */}
      {readLog && (
        <ReadingStatus
          kind="receipt"
          docs={[{ src: "receipt", steps: readLog.steps, state: readLog.state }]}
        />
      )}

      <div className="@container">
        <div className="flex flex-col gap-4 @4xl:flex-row @4xl:items-start">
          <Card className="min-w-0 flex-1">
            {/* Receipt lines with no product yet, above the rows: each needs one, or to be skipped, before Spara. Laid
                out as the sheet under it is (the same head, cells and rules), with the line's colour on its left edge
                as a row's. */}
            {waiting.length > 0 && (
              <table className="w-full table-fixed border-collapse border-b border-border text-sm">
                <thead>
                  <tr className="divide-x divide-border border-b border-border bg-surface text-xs text-muted">
                    <th className={cn(headerCell, "w-[44%] text-left")}>
                      {t("receipt.waitingCol", { count: waiting.length })}
                    </th>
                    <th className={cn(headerCell, "text-left")}>{t("delivery.col.product")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {waiting.map((i) => {
                    const line = receipt!.read.lines[i]!;
                    return (
                      <tr
                        key={i}
                        data-mark={waitKey(i)}
                        className="scroll-my-24 divide-x divide-border transition-colors"
                        style={lit(waitKey(i), lineColour(i))}
                        onMouseEnter={() => setPointed(waitKey(i))}
                        onMouseLeave={() => setPointed((p) => (p === waitKey(i) ? null : p))}
                      >
                        <td
                          className="px-2 py-1.5 align-middle"
                          style={{ boxShadow: `inset 3px 0 0 ${lineColour(i)}` }}
                        >
                          <div className="truncate">{line.name || t("receipt.noName")}</div>
                          <div className="text-xs tabular-nums text-muted">
                            {t("receipt.qtyAt", {
                              qty: line.qty,
                              price: formatOreKr(line.priceOre, { decimals: 2 }),
                            })}
                          </div>
                        </td>
                        <td className="px-2 py-1.5 align-middle">
                          <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <Combobox
                                size="sm"
                                value=""
                                onChange={(v) => choose(i, v)}
                                // Not a product another line is on already: one line per product.
                                options={[
                                  { value: SKIP, label: t("receipt.skip") },
                                  { value: ALCOHOL_FREE, label: t("receipt.alcoholFree") },
                                  ...productOptions.filter(
                                    (o) => !receipt!.chosen.includes(o.value),
                                  ),
                                ]}
                                onCreate={(text) => createFor(i, text)}
                                createLabel={(text) => t("delivery.newProduct", { name: text })}
                                placeholder={t("receipt.pick")}
                                searchPlaceholder={t("receipt.search")}
                                aria-label={t("receipt.productFor", { name: line.name })}
                              />
                            </div>
                            {/* The product is not in the stock yet: made from the line, with what the receipt says
                                filled in. */}
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => createFor(i)}
                              aria-label={t("receipt.createFor", { name: line.name })}
                            >
                              <IconPlus className="size-4" />
                              <span className="hidden @2xl:inline">{t("receipt.create")}</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {/* The receipt's alcohol-free lines: not stocked, so not rows, but on the utlägg as Alkoholfritt. Laid out as
                the waiting lines are. Each can be taken back to waiting, for a line marked so by mistake. */}
            {freeLines.length > 0 && (
              <table className="w-full table-fixed border-collapse border-b border-border text-sm">
                <thead>
                  <tr className="divide-x divide-border border-b border-border bg-surface text-xs text-muted">
                    <th className={cn(headerCell, "w-[44%] text-left")}>
                      {t("receipt.alcoholFreeCol", { count: freeLines.length })}
                    </th>
                    <th className={cn(headerCell, "text-right")}>{t("delivery.col.sum")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {freeLines.map((i) => {
                    const line = receipt!.read.lines[i]!;
                    return (
                      <tr
                        key={i}
                        data-mark={waitKey(i)}
                        className="scroll-my-24 divide-x divide-border transition-colors"
                        style={lit(waitKey(i), lineColour(i))}
                        onMouseEnter={() => setPointed(waitKey(i))}
                        onMouseLeave={() => setPointed((p) => (p === waitKey(i) ? null : p))}
                      >
                        <td
                          className="px-2 py-1.5 align-middle"
                          style={{ boxShadow: `inset 3px 0 0 ${lineColour(i)}` }}
                        >
                          <div className="truncate">{line.name || t("receipt.noName")}</div>
                          <div className="text-xs tabular-nums text-muted">
                            {t("receipt.qtyAt", {
                              qty: line.qty,
                              price: formatOreKr(line.priceOre, { decimals: 2 }),
                            })}
                          </div>
                        </td>
                        <td className="px-2 py-1.5 align-middle">
                          <div className="flex items-center justify-end gap-3">
                            <span className="tabular-nums">
                              {formatOreKr(lineOre(i), { decimals: 2 })}
                            </span>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => choose(i, "")}
                              aria-label={t("receipt.notAlcoholFreeFor", { name: line.name })}
                            >
                              {t("receipt.notAlcoholFree")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {/* On a phone an empty sheet says how it fills: a drop zone for the receipt, then the add row under it. On a
                wide page the receipt panel shows its own drop zone until a receipt is read, so a second one here would
                only repeat it. No column headings over nothing. */}
            {empty && phone && (
              <div className="p-inset">
                <div
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes("Files")) return;
                    e.preventDefault();
                    setDropping(true);
                  }}
                  onDragLeave={() => setDropping(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropping(false);
                    const file = e.dataTransfer.files[0];
                    if (file) void readReceipt(file);
                  }}
                  className={cn(
                    "flex flex-col items-center rounded-control border border-dashed border-border px-6 py-6 text-center transition-colors",
                    dropping && "border-action-from/50 bg-accent-soft/40",
                  )}
                >
                  <p className="text-sm font-medium">
                    {returning ? t("receipt.emptyLeadReturn") : t("receipt.emptyLead")}
                  </p>
                  <p className="mt-1 text-xs text-muted">{t("receipt.emptyHint")}</p>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                    loading={reading}
                    onClick={pickReceipt}
                  >
                    <IconUpload className="size-4" />
                    {t("receipt.read")}
                  </Button>
                </div>
              </div>
            )}

            <table className="w-full table-fixed border-collapse text-sm">
              <thead className={cn(empty && "hidden")}>
                <tr className="divide-x divide-border border-b border-border bg-surface text-xs text-muted">
                  <th className={cn(headerCell, "w-[44%] text-left")}>
                    {t("delivery.col.product")}
                  </th>
                  {/* Columns of their own: the figures are read down against the receipt. */}
                  <th className={cn(headerCell, "w-[18%] text-right")}>
                    {t("delivery.col.price")}
                  </th>
                  <th className={cn(headerCell, "w-[15%]")}>
                    {t(returning ? "delivery.col.out" : "delivery.col.in")}
                  </th>
                  <th className={cn(headerCell, "w-[23%] text-right")}>{t("delivery.col.sum")}</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-divider">
                {rows.map((id) => {
                  const product = byId.get(id);
                  if (!product) return null;
                  const qty = number(id);
                  const price = unitPrice(id);
                  const repriced = price !== product.costPriceOre;
                  return (
                    <tr
                      key={id}
                      data-mark={id}
                      className="scroll-my-24 divide-x divide-border transition-colors"
                      style={lit(id, colourOf(id))}
                      onMouseEnter={() => setPointed(id)}
                      onMouseLeave={() => setPointed((p) => (p === id ? null : p))}
                    >
                      {/* The row's colour as a bar on its left edge: the same as its boxes on the receipt. */}
                      <td
                        className="group px-2 py-1.5 align-middle"
                        style={
                          colourOf(id) ? { boxShadow: `inset 3px 0 0 ${colourOf(id)}` } : undefined
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate">
                            <Link href={href(`/${id}`)} className="font-medium hover:underline">
                              {product.name}
                            </Link>
                          </span>
                          {/* Always visible on a phone, which has no hover; from md it appears with the row. */}
                          <PlainButton
                            onClick={() => drop(id)}
                            className="shrink-0 rounded-control p-0.5 text-muted transition-opacity hover:text-foreground md:opacity-0 md:focus-visible:opacity-100 md:group-hover:opacity-100"
                            aria-label={t("delivery.remove")}
                          >
                            <IconX className="size-4" />
                          </PlainButton>
                        </div>
                        {receiptNotes(id)}
                      </td>
                      {/* Text, not a box: the product's own figure, muted, or the receipt's, which Spara saves on the
                          product, in full colour with what it was under it. The same size as the sum beside it. */}
                      <td
                        className={cn(
                          "px-2 py-1.5 text-right text-sm tabular-nums",
                          price == null ? "text-warning" : !repriced && "text-muted",
                        )}
                      >
                        {price == null
                          ? t("delivery.unpriced")
                          : formatOreKr(price, { decimals: 2 })}
                        {repriced && price != null && (
                          <span className="block text-xs text-muted">
                            {product.costPriceOre == null
                              ? t("delivery.wasUnpriced")
                              : t("delivery.wasPrice", {
                                  price: formatOreKr(product.costPriceOre, { decimals: 2 }),
                                })}
                          </span>
                        )}
                      </td>
                      {/* The input fills the cell however tall the row grows (a receipt note under the name makes it
                          taller): laid over the cell, which keeps the input's height as its least. */}
                      <td className="relative h-10 p-0">{cellFor(product)}</td>
                      {/* The line as the receipt prints it (price times count), blank until there is a count. */}
                      <td className="px-2 py-1.5 text-right text-sm tabular-nums">
                        {qty > 0 && price != null ? formatOreKr(price * qty, { decimals: 2 }) : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              {/* The only way onto an empty sheet, so never hidden. */}
              <tbody className={cn(!empty && "border-t border-border")}>
                <tr className={cn("divide-x divide-border", empty && "border-t border-border")}>
                  <td colSpan={4} className="p-0 align-middle">
                    {/* Scanning a code already on the sheet jumps to its row instead of adding a second one. */}
                    <div className="flex items-center gap-1 pr-1">
                      <div className="min-w-0 flex-1">
                        <Combobox
                          value=""
                          onChange={add}
                          options={productOptions.filter((p) => !rows.includes(p.value))}
                          onCreate={invent}
                          createLabel={(text) => t("delivery.newProduct", { name: text })}
                          placeholder={t("delivery.addProduct")}
                          searchPlaceholder={t("delivery.addSearch")}
                          aria-label={t("delivery.addProduct")}
                          align="left"
                          buttonClassName="h-10 w-full bg-transparent px-2 text-left text-sm text-muted focus-inset"
                        />
                      </div>
                      <IconButton
                        label={t("delivery.scan")}
                        title={t("delivery.scan")}
                        onClick={scan}
                      >
                        <IconScan className="size-4" />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </Card>

          <Card className="w-full shrink-0 @4xl:sticky @4xl:top-14 @4xl:w-80">
            <div className="space-y-4 px-inset py-4">
              <div className="grid gap-3 @lg:grid-cols-[1fr_auto] @4xl:grid-cols-1">
                <Field
                  label={returning ? t("delivery.returnForLabel") : t("delivery.forLabel")}
                  requirement="optional"
                >
                  <Input
                    size="sm"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t("delivery.forPlaceholder")}
                  />
                </Field>
                <div
                  data-mark={DATE_KEY}
                  onMouseEnter={dateBox ? () => setPointed(DATE_KEY) : undefined}
                  onMouseLeave={
                    dateBox ? () => setPointed((p) => (p === DATE_KEY ? null : p)) : undefined
                  }
                  className="-m-1.5 scroll-my-24 rounded-control p-1.5 transition-colors"
                  style={lit(DATE_KEY, dateBox && DATE_COLOUR)}
                >
                  <Field label={t("field.date")} requirement="required">
                    <DateInput
                      size="sm"
                      value={occurredAt}
                      onChange={(e) => setOccurredAt(e.target.value)}
                    />
                  </Field>
                </div>
              </div>
              {paySection}
              {splitSection}
              {receiptCheck}
              {missed.length > 0 && (
                <p className="text-sm text-muted">
                  {t("receipt.missed", { count: missed.length })}
                </p>
              )}
            </div>
            <div className="hidden border-t border-border px-inset py-4 @4xl:block">{saveBar}</div>
          </Card>

          {/* Last in the column, so it stays stuck to the bottom while anything above it is on screen. */}
          <Card className="sticky bottom-(--tab-bar) z-10 px-inset py-3 @4xl:hidden">
            {saveBar}
          </Card>
        </div>
      </div>

      {/* An unpriced product books fine, but the shelf gains nothing for it and the total is short. */}
      {unpriced.length > 0 && <Notice tone="warning">{t("notice.noCostPrice")}</Notice>}

      {overlay}
      {creating && (
        <ProductDialog
          product={null}
          seed={creating.seed}
          knownTags={tagsInUse(products)}
          onClose={() => setCreating(null)}
          onCreated={(id) => choose(creating.line, id, true)}
        />
      )}
    </PageShell>
  );
}
