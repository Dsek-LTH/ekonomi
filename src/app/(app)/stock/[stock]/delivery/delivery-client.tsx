"use client";

// A delivery as a sheet: one row per product and how many came in, for a pallet of many products (the per-product form is in product-actions.tsx).
// Same vocabulary as the event sheet (stock/events/[id]/event-client.tsx) with one count column, since everything bought arrives sealed:
// the route refuses a delivery that moved a rung (`entryFault`, "purchaseArrivesSealed").
// Unlike the event sheet nothing is booked until Spara, since a pallet is checked against its receipt first. The draft is kept in the browser (see `Draft`).
//
// A receipt read here stays in the receipt panel beside the sheet, so the rows are checked against it where they are
// typed. Its lines go straight onto the sheet. A line with no product waits above the rows for one. Where the stock
// keeps its purchases on the stock accounts, Spara can also open the utlägg the purchase is paid back on, with the
// receipt attached and the deliveries pointing at it (docs/stock.md, section 12).
import { useStock } from "@/components/stock/stock-context";
import { useMemo, useState } from "react";
import { useProgressRouter } from "@/components/shell/route-progress";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Button, PlainButton } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { DateInput, Field, Input } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { IconAlert, IconCheck, IconPlus, IconScan, IconX } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { ReceiptPanelSource } from "@/components/receipt/receipt-panel";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { useConfirm } from "@/components/confirm-dialog";
import { useLocalDraft } from "@/lib/ui/use-local-draft";
import { useTypedCells } from "@/components/stock/use-typed-cells";
import {
  ALCOHOL_FREE,
  deliveryDraftKey,
  onePerProduct,
  returnDraftKey,
  SKIP,
  SPLIT_KEYS,
  splitMemoryKey,
  type Direction,
  type Draft,
  type PaidWith,
  type SplitKey,
} from "./draft";
import { PaySection, SplitSection } from "./expense-section";
import { DropZone, ReceiptCheck, ReceiptLines } from "./receipt-section";
import { headerCell, headRow } from "./sheet-style";
import { useHeldReceipt } from "./use-held-receipt";
import { DATE_COLOUR, DATE_KEY, useReceiptMarks } from "./use-receipt-marks";
import { useProductScan } from "@/components/stock/use-product-scan";
import { onItsDay } from "@/lib/stock/sheet-day";
import { isCompleteDate, isFutureDate } from "@/lib/domain/date";
import { fiscalYearLabel, outsideFiscalYear } from "@/lib/ui/fiscal-year";
import { useFiscalYear } from "@/components/shell/fiscal-year-context";
import { tagsInUse } from "@/lib/stock/tags";
import { quantity } from "@/lib/stock/quantity";
import { abvOf, foldName, volumeOf } from "@/lib/stock/receipt";
import { looksAlcoholFree } from "@/lib/stock/alcohol-free";
import { ProductDialog, type ProductSeed } from "../product-dialog";
import { useGridFocus, useSeekFocus } from "@/lib/ui/use-grid-focus";
import type { StockLevelDto } from "@/lib/data/stock";
import type { CreateStockEntry } from "@/lib/api/schemas/stock";
import { usePhone } from "@/lib/ui/media";
import { cn } from "@/lib/ui/utils";
import { formatOreKr } from "@/lib/ui/format";
import { ReadingStatus } from "@/components/receipt/reading-status";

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
  const tCommon = useTranslations("common");
  const tExpense = useTranslations("expenses.wizard");
  const fiscalYear = useFiscalYear();
  const { href, stock } = useStock();
  const router = useProgressRouter();
  const notify = useNotify();
  const confirm = useConfirm();
  const phone = usePhone();
  const { mutate } = useMutation();
  const [saving, setSaving] = useState(false);

  const returning = direction === "return";
  const draftKey = returning ? returnDraftKey(stock) : deliveryDraftKey(stock);
  const [stored, setStored, clearDraft] = useLocalDraft<Draft>(draftKey, {
    rows: [],
    typed: {},
    occurredAt: today,
    note: "",
    paidWith: null,
    openedOn: today,
  });
  const { receipt, setReceipt, reading, readLog, read, hold, forget } = useHeldReceipt(draftKey);
  // A read receipt gives the day too, before any of its lines is on the sheet.
  const untouched = (d: Draft) => d.rows.length === 0 && !receipt;
  const draft = onItsDay(stored, today, untouched(stored));
  const setDraft = (next: (d: Draft) => Draft) =>
    setStored((d) => next(onItsDay(d, today, untouched(d))));
  const { rows, typed, occurredAt, note } = draft;
  // The cards there are. A return is refunded to the card it was bought on, so it has no Eget utlägg. The card is
  // left out for somebody who holds none (`payable`), who cannot make a card utlägg.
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

  /** A product just added, waiting for the caret. */
  const [seeking, setSeeking] = useState<string | null>(null);

  // The caret's own layer, shared with the stocktake sheet.
  const { focusCell, register, handleKey } = useGridFocus();

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const { number, working, reset, cellProps } = useTypedCells({ typed, setTyped });

  // ── The receipt ──
  // The PDF or photo goes to our own server (api/stock/receipt), which reads its lines and matches them to products.
  // Matched lines are added to the sheet at once (a sum, so a count typed by hand keeps it). Prices and learnt names
  // are only written to the products at Spara, so a receipt read and thrown away changes nothing.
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

  const readReceipt = (file: File) =>
    read(file, async (got) => {
      // A sale goes onto a delivery, a return onto a return. One the other way is sent to its own sheet, since it
      // would be booked as the wrong kind here.
      const way: Direction | null =
        got.kind === "sale" ? "in" : got.kind === "return" ? "return" : null;
      if (way && way !== direction) {
        notify.error(way === "return" ? t("receipt.returnOnDelivery") : t("receipt.saleOnReturn"), {
          action: {
            label: way === "return" ? t("supplierReturnSheet.open") : t("delivery.open"),
            href: href(way === "return" ? "/return" : "/delivery"),
          },
        });
        return;
      }
      forget();
      // Another receipt is another purchase, with an utlägg of its own.
      setDraft((d) => ({ ...d, expenseId: undefined }));
      const free = (i: number) => looksAlcoholFree(got.lines[i]!.name);
      const chosen = way
        ? onePerProduct(
            got.matches.map((m, i) => (free(i) ? { productId: null, by: null } : m)),
          ).map((c, i) => (free(i) ? ALCOHOL_FREE : c))
        : got.matches.map(() => SKIP);
      await hold(got, file, chosen);
      if (!way) return;
      got.lines.forEach((line, i) => {
        if (byId.has(chosen[i]!)) addCount(chosen[i]!, line.qty);
      });
      if (got.date) setOccurredAt(got.date);
    });

  /** A waiting line given its product (onto the sheet) or skipped. */
  function choose(i: number, value: string, created = false) {
    if (!receipt) return;
    setReceipt((r) => r && { ...r, chosen: r.chosen.map((c, j) => (j === i ? value : c)) });
    // A product just made is not among `products` until the page refreshes, which the form's save starts. Its row
    // waits in the draft until then.
    if (created || byId.has(value)) addCount(value, receipt.read.lines[i]!.qty);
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

  /** The receipt's lines on a product's row. Also those waiting for a product (""), or alcohol-free. */
  const linesOn = (id: string): number[] =>
    receipt ? receipt.chosen.flatMap((c, i) => (c === id ? [i] : [])) : [];

  /** Nothing on the sheet yet, and no receipt read: the sheet shows how it fills. */
  const empty = rows.length === 0 && !receipt;

  const waiting = linesOn("");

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
  const pendingRows = rows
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
  const freeLines = linesOn(ALCOHOL_FREE);
  const lineOre = (i: number) => {
    const l = receipt!.read.lines[i]!;
    return Math.abs(l.sumOre) + l.qty * l.depositOre;
  };
  const freeOre = freeLines.reduce((sum, i) => sum + lineOre(i), 0);
  const groups = SPLIT_KEYS.map((key) => {
    const onSheet = pendingRows.filter((r) => (byId.get(r.id)?.category ?? "OTHER") === key);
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
  const makingExpense = paidWith !== "NONE" && !draft.expenseId;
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
  // The utlägg's own rules for its date (api/expenses/[id]), asked before anything is written. Refused there, the
  // delivery would be booked beside an utlägg with no date, amount or rows.
  const dateError = !makingExpense
    ? undefined
    : !isCompleteDate(occurredAt)
      ? tExpense("dateIncomplete")
      : isFutureDate(occurredAt)
        ? tExpense("dateFuture")
        : outsideFiscalYear(fiscalYear, occurredAt)
          ? tCommon("dateOutsideFiscalYear", { year: fiscalYearLabel(fiscalYear!) })
          : undefined;
  const canSave =
    pendingRows.length > 0 && waiting.length === 0 && splitUnpicked === 0 && !dateError;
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
    for (const { id } of pendingRows) {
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
   * (the receipt's total, else the sheet's with the alcohol-free lines), and a row per drink group with the cost centre picked on the sheet.
   * Sending it for attest is theirs, on the utlägg.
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
        grossAmount: (returning ? -1 : 1) * (receiptTotal ?? totalOre + freeOre),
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
    if (!canSave || saving) return;
    setSaving(true);
    const written: string[] = [];
    let expenseId = draft.expenseId ?? null;
    try {
      if (!(await learnFromReceipt())) return;
      if (makingExpense) {
        const made = await openExpense();
        if (!made) return;
        expenseId = made;
        // Kept before the rows are written: if one is refused, the next Spara goes on with this one.
        setDraft((d) => ({ ...d, expenseId: made }));
        setRemembered((r) => ({ ...r, ...Object.fromEntries(groups.map((g) => [g.key, g.code])) }));
      }
      for (const row of pendingRows) {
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
    const all = written.length === pendingRows.length;
    if (all) {
      forget();
      // The next delivery is another day, for something else.
      setDraft((d) => ({
        ...d,
        occurredAt: today,
        note: "",
        openedOn: today,
        split: undefined,
        expenseId: undefined,
      }));
    }
    if (expenseId && all) {
      // The utlägg is the next thing to do: sending it for attest.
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
      message: t("delivery.discardMessage", { count: pendingRows.length }),
      confirmLabel: t("delivery.discard"),
      tone: "danger",
    });
    if (!ok) return;
    clearDraft();
    forget();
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

  /** `created`: just made here, so not among `products` until the page refreshes. Its row waits in the draft until then. */
  function add(id: string, created = false) {
    if (!created && !byId.has(id)) return;
    setRows((prev) => (prev.includes(id) ? prev : [...prev, id]));
    // Straight into the box.
    setSeeking(id);
  }

  // Scanning a barcode onto the sheet and inventing a product, shared with the stocktake event.
  const { scan, invent, overlay } = useProductScan({
    unknownError: t("scan.unknown"),
    knownTags: tagsInUse(products),
    onScanned: add,
  });

  // ── Walking the sheet ──
  // Enter down a column of counts, rather than the browser's tab order through each row's link and remove button (lib/ui/grid-nav.ts).
  const grid: (string | null)[][] = rows.map((id) => [id]);

  // The row may appear after the add, and again when a just-created product arrives (lib/ui/use-grid-focus.ts).
  useSeekFocus(seeking, () => setSeeking(null), focusCell, [products, rows]);

  // One column, so left/right stay with the text.
  const onCellKey = (e: React.KeyboardEvent<HTMLInputElement>, id: string) =>
    handleKey(e, id, grid, { onEscape: reset });

  // ── A cell ──
  // A function returning an input, not a component: one declared here is a new type each render and would drop focus on the first keystroke.
  function cellFor(product: StockLevelDto) {
    const id = product.id;
    return (
      <input
        ref={register(id)}
        {...cellProps(id)}
        className={cn(
          "absolute inset-0 block size-full bg-transparent px-2 text-center text-sm tabular-nums placeholder:text-muted focus-inset",
          number(id) > 0 && "bg-warning-soft/60 font-medium",
        )}
        title={working(id)}
        placeholder="0"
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
        : pendingRows.length > 0
          ? t("delivery.rowCount", { count: pendingRows.length })
          : null;
  const saveLabel = !makingExpense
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
            {formatOreKr(totalOre + (makingExpense ? freeOre : 0), { decimals: 2 })}
          </span>
        </span>
        {saveStatus && <div className="text-xs text-muted">{saveStatus}</div>}
      </div>
      <div className="flex items-center gap-2">
        {pendingRows.length > 0 && (
          <Button variant="secondary" onClick={discard} disabled={saving}>
            <IconX className="size-4" />
            {t("delivery.discard")}
          </Button>
        )}
        <Button onClick={save} disabled={!canSave} loading={saving}>
          <IconCheck className="size-4" />
          {saveLabel}
        </Button>
      </div>
    </div>
  );

  // The cards that can be chosen. A card is not offered to somebody who holds none (as in the utlägg wizard). A
  // return by such a person has only Inget utlägg left, said in a line rather than a card with nothing beside it.
  const payCards = payChoices.filter(payable);
  const marks = useReceiptMarks(receipt, occurredAt);
  const { colourOf, dateBox } = marks;

  const panelDocs = receipt
    ? [
        {
          src: receipt.url,
          mimeType: receipt.file.type || "image/jpeg",
          filename: receipt.file.name,
          marks: marks.marks,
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

      {/* How the receipt's reading went, in one line over the sheet, as on an utlägg (components/receipt/reading-status.tsx). */}
      {readLog && (
        <ReadingStatus
          kind="receipt"
          docs={[{ src: "receipt", steps: readLog.steps, state: readLog.state }]}
        />
      )}

      {/* A container, not the viewport: the receipt panel takes its share of the width beside the page. In the order
          the work is done: the rows, then what they were bought for and how they were paid, then Spara. Where there is
          room the closing card is beside the rows (sticky). Otherwise it is under them, and the total and Spara ride a
          bar stuck to the bottom while the rows scroll. */}
      <div className="@container">
        <div className="flex flex-col gap-4 @4xl:flex-row @4xl:items-start">
          <Card className="min-w-0 flex-1">
            {/* Receipt lines with no product yet, above the rows: each needs one, or to be skipped, before Spara. Laid
                out as the sheet under it is (the same head, cells and rules), with the line's colour on its left edge
                as a row's. */}
            {waiting.length > 0 && (
              <ReceiptLines
                receipt={receipt!}
                lines={waiting}
                marks={marks}
                heading={t("receipt.waitingCol", { count: waiting.length })}
                secondHead={
                  <th className={cn(headerCell, "text-left")}>{t("delivery.col.product")}</th>
                }
              >
                {(i, line) => (
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <Combobox
                        value=""
                        onChange={(v) => choose(i, v)}
                        // Not a product another line is on already: one line per product.
                        options={[
                          { value: SKIP, label: t("receipt.skip") },
                          { value: ALCOHOL_FREE, label: t("receipt.alcoholFree") },
                          ...productOptions.filter((o) => !receipt!.chosen.includes(o.value)),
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
                      iconOnly={t("receipt.createFor", { name: line.name })}
                      variant="secondary"
                      onClick={() => createFor(i)}
                    >
                      <IconPlus className="size-4" />
                    </Button>
                  </div>
                )}
              </ReceiptLines>
            )}

            {/* The receipt's alcohol-free lines: not stocked, so not rows, but on the utlägg as Alkoholfritt. Laid out as
                the waiting lines are. Each can be taken back to waiting, for a line marked so by mistake. */}
            {freeLines.length > 0 && (
              <ReceiptLines
                receipt={receipt!}
                lines={freeLines}
                marks={marks}
                heading={t("receipt.alcoholFreeCol", { count: freeLines.length })}
                secondHead={
                  <th className={cn(headerCell, "text-right")}>{t("delivery.col.sum")}</th>
                }
              >
                {(i, line) => (
                  <div className="flex items-center justify-end gap-3">
                    <span className="tabular-nums">{formatOreKr(lineOre(i), { decimals: 2 })}</span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => choose(i, "")}
                      aria-label={t("receipt.notAlcoholFreeFor", { name: line.name })}
                    >
                      {t("receipt.notAlcoholFree")}
                    </Button>
                  </div>
                )}
              </ReceiptLines>
            )}

            {/* On a phone an empty sheet says how it fills: a drop zone for the receipt, then the add row under it. On a
                wide page the receipt panel shows its own drop zone until a receipt is read, so a second one here would
                only repeat it. No column headings over nothing. */}
            {empty && phone && (
              <DropZone
                returning={returning}
                reading={reading}
                onFile={(file) => void readReceipt(file)}
              />
            )}

            <table className="w-full table-fixed border-collapse text-sm">
              <thead className={cn(empty && "hidden")}>
                <tr className={headRow}>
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
                      style={marks.lit(id, colourOf(id))}
                      {...marks.pointing(id)}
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
                            className="shrink-0 rounded-full p-0.5 text-muted transition-opacity hover:text-foreground md:opacity-0 md:focus-visible:opacity-100 md:group-hover:opacity-100"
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
                          onChange={(id) => add(id)}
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
            <CardBody className="space-y-4">
              <div className="grid gap-3 @lg:grid-cols-[1fr_auto] @4xl:grid-cols-1">
                <Field
                  label={returning ? t("delivery.returnForLabel") : t("delivery.forLabel")}
                  requirement="optional"
                >
                  <Input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t("delivery.forPlaceholder")}
                  />
                </Field>
                <div
                  data-mark={DATE_KEY}
                  {...(dateBox && marks.pointing(DATE_KEY))}
                  className="-m-1.5 scroll-my-24 rounded-control p-1.5 transition-colors"
                  style={marks.lit(DATE_KEY, dateBox && DATE_COLOUR)}
                >
                  <Field label={t("field.date")} requirement="required" error={dateError}>
                    <DateInput value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
                  </Field>
                </div>
              </div>
              <PaySection
                cards={payCards}
                paidWith={paidWith}
                returning={returning}
                noCard={makesExpense && !holdsCard}
                expenseId={draft.expenseId}
                onPick={(p) => setDraft((d) => ({ ...d, paidWith: p }))}
                onNewExpense={() => setDraft((d) => ({ ...d, expenseId: undefined }))}
              />
              {makingExpense && groups.length > 0 && (
                <SplitSection
                  groups={groups}
                  labelOf={splitLabel}
                  costCenters={costCenters}
                  onPick={pickCostCenter}
                  onComment={setSplitComment}
                />
              )}
              {/* With some rows booked already, what is left on the sheet is not the whole receipt. */}
              {receipt && !draft.expenseId && (
                <ReceiptCheck
                  noLines={receipt.read.kind === "none"}
                  receiptOre={receiptTotal}
                  sheetOre={totalOre + freeOre}
                />
              )}
              {marks.missed.length > 0 && (
                <p className="text-sm text-muted">
                  {t("receipt.missed", { count: marks.missed.length })}
                </p>
              )}
            </CardBody>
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
