"use client";

// One event as a sheet: three columns (ut, in, spill) and a row per product. A cell holds the night's total for that column,
// and leaving it writes the difference to the append-only log, so a mistake is fixed where it was made.
// A cell carries the total it was decided against and the server refuses it if the log has moved (lib/stock/cells.ts),
// so two phones in a cellar do not overwrite each other. Untouched cells are never sent.
// On a phone the three columns become one at a time, which keeps a row on one line.
import { useStock } from "@/components/stock/stock-context";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { CardFooterBar } from "@/components/action-bar";
import { EditableText } from "@/components/ui/editable-text";
import { Combobox } from "@/components/ui/combobox";
import { EmptyNote } from "@/components/ui/empty-state";
import { TableScroll } from "@/components/ui/table-scroll";
import { IconButton } from "@/components/ui/icon-button";
import { Button } from "@/components/ui/button";
import { FilterTabs } from "@/components/ui/filter-tabs";
import {
  IconAlert,
  IconCheck,
  IconDots,
  IconList,
  IconScan,
  IconSwap,
  IconTrash,
  IconViewTable,
  IconX,
} from "@/components/ui/icons";
import { ViewToggle } from "@/components/ui/view-toggle";
import { Menu, MenuItem } from "@/components/ui/menu";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { useGoUp } from "@/components/shell/route-history";
import { useConfirm } from "@/components/confirm-dialog";
import { useLocalDraft } from "@/lib/ui/use-local-draft";
import { useProductScan } from "@/components/stock/use-product-scan";
import { tagsInUse } from "@/lib/stock/tags";
import {
  CELL_KINDS,
  WHOLE,
  beforeTheNight,
  cellFault,
  cellKey,
  totalsFromCells,
  type CellKind,
} from "@/lib/stock/cells";
import { LEVELS, type BottleStock, type OpenBottles } from "@/lib/stock/levels";
import { isExpression, isQuantityInput, quantity } from "@/lib/stock/quantity";
import { useGridFocus, useSeekFocus } from "@/lib/ui/use-grid-focus";
import type { StockChangeDto, StockLevelDto, StockEventDetailDto } from "@/lib/data/stock";
import { soldValue, type TagTotals } from "@/lib/stock/event";
import { ChangeFeed } from "@/components/stock/change-feed";
import { Bottle } from "@/components/stock/bottle-levels";
import { CategoryMark } from "@/components/stock/category-mark";
import type { PatchStockEvent, WriteStockCells } from "@/lib/api/schemas/stock";
import { cn } from "@/lib/ui/utils";
import { usePhone } from "@/lib/ui/media";
import { formatMovementLitres, formatOreKr } from "@/lib/ui/format";

/** A figure in the product's own unit: litres for a spirit, a count otherwise. */
const amount = (kind: string, n: number): string =>
  kind === "VOLUME" ? formatMovementLitres(n) : String(n);

export default function EventClient({
  event,
  products,
  changes,
  canManage,
}: {
  event: StockEventDetailDto;
  products: StockLevelDto[];
  changes: StockChangeDto[];
  canManage: boolean;
}) {
  const t = useTranslations("stock");
  const { href, groups: stockGroups } = useStock();
  const router = useRouter();
  const phone = usePhone();
  const { pending, mutate } = useMutation();
  const confirm = useConfirm();
  const notify = useNotify();
  const goUp = useGoUp();

  // Only the cells somebody is typing in; everything else reads from the event. Kept in localStorage per event until saved, since it exists nowhere else.
  const [typed, setTyped, clearDraft] = useLocalDraft<Record<string, string>>(
    `stock:event:${event.id}:draft`,
    {},
  );
  /** What this page has written since the server last told it anything: `booked` is a cell's new figure, `shifted` what the cellar owes for it. Re-read on a refusal. */
  const [booked, setBooked] = useState<Record<string, number>>({});
  const [shifted, setShifted] = useState<Record<string, { units: number; open: OpenBottles }>>({});
  const [added, setAdded] = useState<string[]>([]);
  const [column, setColumn] = useState<CellKind>("CHECKOUT");
  /** The sheet, or how its figures got there. See the page's collections. */
  const [view, setView] = useState<"sheet" | "changes">("sheet");
  const locale = useLocale();
  /** A product a scan has just put on the sheet, waiting for the caret. */
  const [seeking, setSeeking] = useState<string | null>(null);
  /** Which cell has the caret. A cell shows its working only while it does. */
  const [focusKey, setFocusKey] = useState<string | null>(null);
  /** The row whose product is being changed: its name is a picker until chosen or called off. */
  const [swapping, setSwapping] = useState<string | null>(null);
  /** Rungs somebody asked for that `drawnLines` would otherwise leave out, by product. */
  const [opened, setOpened] = useState<Record<string, number[]>>({});
  /** A rung just asked for, as `productId|level`, waiting for the caret. */
  const [aim, setAim] = useState<string | null>(null);

  /** Every cell's input, so the keyboard can move between them. */
  const { focusCell, register, handleKey } = useGridFocus();

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lineOf = useMemo(() => new Map(event.lines.map((l) => [l.productId, l])), [event.lines]);

  /** What every cell is booked at: the log, plus what this page has written. */
  const base = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of event.lines) {
      for (const [suffix, value] of Object.entries(line.cells)) {
        map.set(`${line.productId}|${suffix}`, value);
      }
    }
    for (const [key, value] of Object.entries(booked)) map.set(key, value);
    return map;
  }, [event.lines, booked]);

  /** What the cellar holds, less whatever this page has taken off it since. */
  function shelfFor(product: StockLevelDto): BottleStock {
    const since = shifted[product.id];
    if (!since) return { sealed: product.onHand.units, open: product.onHand.open };
    const open: OpenBottles = { ...product.onHand.open };
    for (const level of LEVELS) open[level] = (open[level] ?? 0) + (since.open[level] ?? 0);
    return { sealed: product.onHand.units + since.units, open };
  }

  // ── What is on the sheet ──
  // The products the night already touched in the event's order, then those added since. The sheet never takes one off:
  // a product with movements booked is part of what happened. The draft names added rows too, so anything typed shows after a reload.
  const drafted = Object.entries(typed)
    .filter(([, text]) => text.trim() !== "")
    .map(([key]) => key.split("|")[0]);
  const rows: string[] = [
    ...event.lines.map((l) => l.productId),
    ...[...added, ...drafted].filter(
      (id, i, all) => !lineOf.has(id) && byId.has(id) && all.indexOf(id) === i,
    ),
  ];

  /** The drawn rows by product type in the order every stock screen keeps them. The keyboard grid is built from `shown`, so it walks rows in drawn order. */
  const rank = (id: string): number => {
    const at = stockGroups.findIndex((g) => g.id === byId.get(id)?.groupId);
    return at === -1 ? stockGroups.length : at;
  };
  const shown = [...rows].sort((a, b) => rank(a) - rank(b));
  const groups: [string, string[]][] = [];
  for (const id of shown) {
    const group = byId.get(id)?.groupId ?? "";
    const last = groups[groups.length - 1];
    if (last && last[0] === group) last[1].push(id);
    else groups.push([group, [id]]);
  }

  /** What the log says a cell is, as text. Nothing at all when it is nothing. */
  const bookedText = (key: string): string => {
    const n = base.get(key) ?? 0;
    return n === 0 ? "" : String(n);
  };

  const number = (key: string): number => {
    const text = typed[key];
    if (text === undefined) return base.get(key) ?? 0;
    if (text.trim() === "") return 0;
    const q = quantity(text);
    return q.ok ? q.value : (base.get(key) ?? 0);
  };

  /** Every cell as it currently reads, typing included, so a count typed into Ut unlocks In on the same keystroke. */
  const live = useMemo(() => {
    const map = new Map(base);
    for (const key of Object.keys(typed)) map.set(key, number(key));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, typed]);

  // ── Worked out once a render, not once a cell ──
  // They depend on the product, not the cell, and `lockOn` asks for every cell twice, so they are looked up per product.
  const shelves = new Map<string, BottleStock>();
  const nights = new Map<string, TagTotals>();
  for (const productId of rows) {
    const product = byId.get(productId);
    if (!product) continue;
    shelves.set(productId, shelfFor(product));
    nights.set(productId, totalsFromCells(product, productId, live));
  }

  const shelfOf = (product: StockLevelDto): BottleStock =>
    shelves.get(product.id) ?? shelfFor(product);

  const nightOf = (product: StockLevelDto): TagTotals =>
    nights.get(product.id) ?? totalsFromCells(product, product.id, live);

  /** What the night's use of a product cost, in öre, at the moving average the server sent. */
  const soldOre = (product: StockLevelDto, sold: number): number =>
    soldValue(product, sold, event.unitCostOre[product.id] ?? 0);

  /** What the night's use of a group's products cost, in öre. */
  const groupOre = (ids: string[]): number =>
    ids.reduce((sum, id) => {
      const product = byId.get(id);
      return product ? sum + soldOre(product, nightOf(product).sold) : sum;
    }, 0);

  /** How many of these the event had to take when it started, not what is on the shelf now: the ladder is measured against what the night found (see `beforeTheNight`). */
  const available = (product: StockLevelDto, level: number): number =>
    beforeTheNight(shelfOf(product), base, product.id, level);

  /** What a cell shows: the working (`24*10+30`) while focused, the answer otherwise (as in budget/[budgetId]/use-budget-cells.tsx). */
  const display = (key: string): string => {
    const raw = typed[key];
    if (raw === undefined) return bookedText(key);
    if (focusKey === key) return raw;
    if (raw.trim() === "") return "";
    const q = quantity(raw);
    // A sum that does not add up yet stays as typed.
    return q.ok ? String(q.value) : raw;
  };

  // ── What cannot be typed in at all ──
  // A lock says no figure could go here (this vodka had no 60 % bottles when the night began). A fault says that figure is too big, and the caret stays.
  // Never locked: a cell with something already booked (the figure must stay correctable) or one being worked in.
  type Lock = "nothingOnShelf" | "nothingOut";

  function lockOn(product: StockLevelDto, kind: CellKind, level: number): Lock | null {
    const key = cellKey({ productId: product.id, kind, level });
    if ((base.get(key) ?? 0) !== 0) return null;
    if (typed[key] !== undefined || focusKey === key) return null;
    if (kind === "CHECKOUT") {
      return available(product, level) === 0 ? "nothingOnShelf" : null;
    }
    // Nothing can come home or be dropped from a night that took nothing out. How much is unaccounted for is a fault, not a lock.
    return nightOf(product).out === 0 ? "nothingOut" : null;
  }

  /** A cell key, taken apart. */
  const refOf = (key: string) => {
    const [productId, kind, level] = key.split("|");
    return { productId, kind: kind as CellKind, level: Number(level) };
  };

  /** The cells somebody has typed a different figure into. */
  const changed = Object.keys(typed).filter(
    (key) => byId.has(refOf(key).productId) && number(key) !== (base.get(key) ?? 0),
  );

  /** Why a cell cannot hold what was typed. `cellFault` is the server's own rule. Keyed by cell, not product, so the cell you clear to fix a mess is not itself refused. */
  const faults = new Map<string, string>();
  for (const key of changed) {
    const ref = refOf(key);
    const product = byId.get(ref.productId);
    if (!product) continue;
    // `live`, not `base`: the night's arithmetic is about what the sheet says, and most of a sheet is unsaved for most of an evening.
    // The cellar half of the rule still reads `base`, since the shelf has moved for those rows only. See SheetState in lib/stock/cells.ts.
    const bad = cellFault(
      product,
      shelfOf(product),
      { sheet: live, booked: base },
      ref,
      number(key),
    );
    if (bad) faults.set(key, bad);
  }

  /** The first thing wrong with a product's cells, for the row to say. */
  const faultOn = (productId: string): string | undefined => {
    for (const [key, fault] of faults) if (refOf(key).productId === productId) return fault;
    return undefined;
  };

  /** The fault the save bar says in full: the one in the cell with the caret, else the first. */
  const shownFault: [string, string] | undefined =
    focusKey && faults.has(focusKey)
      ? [focusKey, faults.get(focusKey)!]
      : faults.entries().next().value;

  // ── Typing ──
  function type(key: string, text: string) {
    if (!isQuantityInput(text)) return;
    setTyped((prev) => ({ ...prev, [key]: text }));
  }

  /**
   * Write everything typed as one request: the route applies the array of cells in one transaction (api/stock/events/[id]/cells/route.ts).
   * Every cell carries the figure it was decided against, so the server refuses if another phone has moved the row.
   * Cells the rule already refuses are held back, not sent.
   */
  async function save() {
    const cells = changed
      .filter((key) => !faults.has(key))
      .map((key) => {
        const ref = refOf(key);
        return { ...ref, expected: base.get(key) ?? 0, qty: number(key) };
      });
    if (cells.length === 0) return;

    const body: WriteStockCells = {
      occurredAt: event.date,
      cells: cells.map((c) => ({
        productId: c.productId,
        kind: c.kind,
        level: c.level as WriteStockCells["cells"][number]["level"],
        expected: c.expected,
        qty: c.qty,
      })),
    };
    const done = await mutate<{ written: number }>(`/api/stock/events/${event.id}/cells`, {
      key: "save",
      method: "POST",
      body,
      refresh: false,
      error: t("event.sheet.failed"),
    });

    if (!done) {
      // Refused, most often because another phone moved a cell. The draft is kept; re-reading makes the next attempt carry the right `expected`.
      setBooked({});
      setShifted({});
      router.refresh();
      return;
    }

    // Saved: the draft goes and the truth is re-read rather than reconstructed.
    setBooked({});
    setShifted({});
    clearDraft();
    router.refresh();
  }

  /** Throw away everything typed and not saved. Asked first: the draft is the only copy. */
  async function discard() {
    const ok = await confirm({
      title: t("event.sheet.discardTitle"),
      message: t("event.sheet.discardMessage", { count: changed.length }),
      confirmLabel: t("event.sheet.discard"),
      tone: "danger",
    });
    if (ok) clearDraft();
  }

  /**
   * Undo the night. The question changes with what is booked on it, as on the product page.
   * The draft goes too (localStorage under the event's id).
   */
  async function rename(raw: string) {
    const name = raw.trim();
    if (!name) {
      notify.error(t("event.field.nameRequired"));
      return false;
    }
    return patchEvent({ name, date: event.date });
  }
  async function patchEvent(body: PatchStockEvent) {
    const done = await mutate(`/api/stock/events/${event.id}`, {
      method: "PATCH",
      body,
      error: t("event.editFailed"),
      success: t("event.edited"),
    });
    return done !== null;
  }

  async function remove() {
    const ok = await confirm({
      title: t("event.removeTitle", { name: event.name }),
      message:
        event.entries > 0
          ? t("event.removeUsed", { count: event.entries, products: event.products })
          : t("event.removeDescription"),
      confirmLabel: t("event.remove"),
      tone: "danger",
    });
    if (!ok) return;
    const gone = await mutate<{ entries: number; products: number }>(
      `/api/stock/events/${event.id}`,
      { method: "DELETE", error: t("event.removeFailed") },
    );
    if (gone === null) return;
    clearDraft();
    // Counted by the transaction, not the page: somebody else may have booked in between.
    notify.success(
      gone.entries > 0 ? t("event.removedWithLog", { count: gone.entries }) : t("event.removed"),
    );
    // Not a push. The event is gone, and Back must not lead to its page.
    goUp(href("/events"));
  }

  /** Take a product off the event: typed into the draft as zeros, so a booked product keeps its line until the next save. One only added here simply goes. */
  function drop(productId: string) {
    const product = byId.get(productId);
    if (!product) return;
    setTyped((prev) => {
      const next = { ...prev };
      for (const kind of CELL_KINDS) {
        for (const level of sheetLines(product)) {
          const key = cellKey({ productId, kind, level });
          // "" reads as a zero and books no row at all.
          if ((base.get(key) ?? 0) !== 0) next[key] = "";
          else delete next[key];
        }
      }
      return next;
    });
    setAdded((prev) => prev.filter((id) => id !== productId));
  }

  /**
   * The same row, a different product: the counts were never the mistake, so what was out, home and broken carry over, typed and saved alike.
   * Saved figures are zeroed on the old product and written on the new one (ordinary cells, one transaction).
   * Only between products of the same kind: a spirit's rungs have nowhere to go on a can.
   */
  function swap(fromId: string, toId: string) {
    const from = byId.get(fromId);
    if (!from || fromId === toId || !byId.has(toId)) return;

    // Read first, write second: reading `typed` and `base` inside the updater would read them out of the state React hands back.
    const moves = CELL_KINDS.flatMap((kind) =>
      sheetLines(from).map((level) => ({
        fromKey: cellKey({ productId: fromId, kind, level }),
        toKey: cellKey({ productId: toId, kind, level }),
        qty: number(cellKey({ productId: fromId, kind, level })),
      })),
    );

    setTyped((prev) => {
      const next = { ...prev };
      for (const { fromKey, toKey, qty } of moves) {
        // Clear the old one as `drop` does: "" where a row is booked, nothing where there never was one.
        if ((base.get(fromKey) ?? 0) !== 0) next[fromKey] = "";
        else delete next[fromKey];
        // The target is never already on the sheet (the picker only offers products that are not).
        if (qty > 0) next[toKey] = String(qty);
      }
      return next;
    });
    setAdded((prev) => {
      const without = prev.filter((id) => id !== fromId);
      return without.includes(toId) || lineOf.has(toId) ? without : [...without, toId];
    });
    setSwapping(null);
  }

  function add(productId: string) {
    if (!byId.has(productId)) return;
    setAdded((prev) => (prev.includes(productId) ? prev : [...prev, productId]));
    // Straight into the first box it can take: Ut for a new product, since In and Spill lock until something has gone out.
    setSeeking(productId);
  }

  // Scanning a barcode onto the sheet and inventing a product, shared with the delivery sheet.
  const { scan, invent, overlay } = useProductScan({
    unknownError: t("scan.unknown"),
    knownTags: tagsInUse(products),
    onScanned: (id) => {
      add(id);
      setSeeking(id);
    },
    onCreated: (id) => {
      add(id);
      setSeeking(id);
    },
  });

  // ── The grid ──
  // Same cell vocabulary as the voucher editor (components/voucher-editor.tsx): `divide-*` rules, a fixed layout, and `p-0` cells around a bare
  // full-height input so the focus ring lands on the cell.
  const headerCell = "px-2 py-1.5 text-center font-medium";
  /** How many columns a full-width row spans: all from md, the three that show on a phone. A span counts only displayed cells. */
  const span = phone ? 3 : CELL_KINDS.length + 2;
  // 32px, not the voucher editor's 40: an event sheet runs to forty products and their rungs.
  // `scroll-mt`: a cell moved to by keyboard stops below the pinned toolbar and head, not under them.
  const cellInput =
    "block h-8 w-full scroll-mt-[calc(var(--sticky-top)+0.5rem+var(--sheet-tools,0px)+2rem)] px-2 text-center text-sm tabular-nums placeholder:text-muted focus-inset";

  /**
   * The rows a product takes up: a can is one row, a spirit its name then one row per rung of its ladder.
   * All three columns are live on every row, spill included (a dropped bottle loses everything left in it).
   */
  const sheetLines = (product: StockLevelDto): number[] =>
    product.kind !== "VOLUME" ? [WHOLE] : [WHOLE, ...LEVELS];

  /**
   * The rows actually drawn. Whole always, a part-full rung only when the night found bottles at it, a figure is on it
   * or somebody asked for it. Most spirits have one or two open bottles, so the full ladder was mostly locked cells.
   * The rest stay one click away under the ladder: a bottle that went out whole can come home at any level.
   */
  const drawnLines = (product: StockLevelDto): number[] =>
    sheetLines(product).filter(
      (level) =>
        level === WHOLE ||
        available(product, level) > 0 ||
        opened[product.id]?.includes(level) ||
        CELL_KINDS.some((kind) => {
          const key = cellKey({ productId: product.id, kind, level });
          return (live.get(key) ?? 0) !== 0 || typed[key] !== undefined;
        }),
    );

  /** Draw a rung the ladder left out, and put the caret in it. */
  function showLevel(productId: string, level: number) {
    setOpened((prev) => ({ ...prev, [productId]: [...(prev[productId] ?? []), level] }));
    setAim(`${productId}|${level}`);
  }

  const rungName = (level: number): string =>
    level === WHOLE ? t("event.level.sealed") : t("event.level.rung", { level });

  // ── Walking the grid ──
  // A row per line of the sheet and a column per direction; locked cells are holes. Movement is lib/ui/grid-nav.ts,
  // not the budget sheet's `use-cell-edit`, since tabbing here would pass each row's product link and remove button.
  const grid: (string | null)[][] = [];
  for (const productId of shown) {
    const product = byId.get(productId);
    if (!product) continue;
    for (const level of drawnLines(product)) {
      grid.push(
        CELL_KINDS.map((kind) =>
          lockOn(product, kind, level) ? null : cellKey({ productId, kind, level }),
        ),
      );
    }
  }

  /**
   * Put the caret in the first box a newly added product can take: Ut for a product new to the event (In and Spill lock
   * until something has gone out), else the column the phone shows. An effect, since the row appears a render after `add`.
   */
  // The row may appear after the add and again when the server sends a just-created product. See lib/ui/use-grid-focus.ts.
  // The first cell that will take the caret, walking the product's rungs then the three kinds.
  useSeekFocus(
    seeking,
    () => setSeeking(null),
    (productId) => {
      const product = byId.get(productId);
      if (!product) return false;
      for (const level of drawnLines(product)) {
        for (const kind of CELL_KINDS) {
          if (focusCell(cellKey({ productId, kind, level }))) return true;
        }
      }
      return false;
    },
    [products, added],
  );

  // The rung just drawn is there by the time this runs. Its first open box takes the caret: In, most often, since a
  // rung nobody had bottles at cannot send any out. On a phone only the column showing can take it.
  useSeekFocus(
    aim,
    () => setAim(null),
    (wanted) => {
      const [productId, level] = wanted.split("|");
      for (const kind of phone ? [column] : CELL_KINDS) {
        if (focusCell(cellKey({ productId, kind, level: Number(level) }))) break;
      }
      // Done either way: a rung whose boxes are all locked has nowhere to put it.
      return true;
    },
    [opened],
  );

  const onCellKey = (e: React.KeyboardEvent<HTMLInputElement>, key: string) =>
    handleKey(e, key, grid, {
      // Three columns wide, and a cell can hold `24*10+30`.
      horizontal: true,
      onEscape: (k) => setTyped((prev) => ({ ...prev, [k]: bookedText(k) })),
    });

  // The pinned toolbar's height as `--sheet-tools` on the card, so the column head pins right
  // under it. It differs by screen (a phone's taller controls and its column tabs), hence measured.
  const cardRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tools = toolsRef.current;
    const card = cardRef.current;
    if (!tools || !card) return;
    const ro = new ResizeObserver(() =>
      card.style.setProperty("--sheet-tools", `${tools.offsetHeight}px`),
    );
    ro.observe(tools);
    return () => ro.disconnect();
  }, [view]);

  // ── A cell ──
  // A function returning an input, not a component: one declared here is a new type each render and would drop focus on the first keystroke.
  function cellFor(product: StockLevelDto, kind: CellKind, level: number) {
    const lock = lockOn(product, kind, level);
    if (lock) {
      return (
        // Blank and greyed, not an icon: on a spirit's ladder half the grid can be locked, and the boxes that take a figure should stand out.
        <span className="block h-8 bg-surface/70" title={t(`event.sheet.locked.${lock}`)}>
          <span className="sr-only">{t(`event.sheet.locked.${lock}`)}</span>
        </span>
      );
    }

    const key = cellKey({ productId: product.id, kind, level });
    const raw = typed[key];
    const changed = raw !== undefined && number(key) !== (base.get(key) ?? 0);
    const working = raw !== undefined && focusKey !== key && isExpression(raw);
    const fault = faults.get(key);
    return (
      <input
        ref={register(key)}
        inputMode="numeric"
        className={cn(
          cellInput,
          // A figure that cannot be booked over one on its way to the log over one that merely holds working.
          // One background per cell, never two: cn() only joins, and a `bg-transparent` beside a tint won or lost
          // by stylesheet order (it hid the red).
          fault
            ? "bg-danger-soft font-medium text-danger"
            : changed
              ? "bg-warning-soft/60 font-medium"
              : working
                ? "bg-accent-soft/40"
                : "bg-transparent",
          pending === key && "text-muted",
        )}
        value={display(key)}
        title={fault ? t(`fault.${fault}`) : working ? raw : undefined}
        aria-invalid={fault ? true : undefined}
        placeholder="0"
        disabled={!canManage}
        // Arriving seeds the cell with what it says, so editing 120 to 100 is an edit.
        onFocus={(e) => {
          setFocusKey(key);
          setTyped((prev) =>
            prev[key] === undefined ? { ...prev, [key]: bookedText(key) } : prev,
          );
          const el = e.currentTarget;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => type(key, e.target.value)}
        onBlur={() => setFocusKey((k) => (k === key ? null : k))}
        onKeyDown={(e) => onCellKey(e, key)}
        aria-label={`${product.name} - ${t(`kind.${kind}`)}${
          product.kind === "VOLUME" ? ` - ${rungName(level)}` : ""
        }`}
      />
    );
  }

  // The night's date as people say it, weekday first.
  const longDate = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${event.date}T12:00:00`));
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "long" }).format(
    new Date(`${event.date}T12:00:00`),
  );

  return (
    // Five short columns: at full width the counts sit far from the names they belong to.
    <PageShell
      className="mx-auto max-w-4xl"
      title={
        <EditableText
          value={event.name}
          label={t("event.rename")}
          placeholder={t("event.field.namePlaceholder")}
          disabled={!canManage}
          onSave={rename}
        />
      }
      back={href("/events")}
      width="wide"
      // What applies to the whole night: how it is drawn and the menu of what is done to the night itself.
      aside={
        <>
          {/* The night's date at the end of the title line, the weekday in words beside the field. */}
          <span className="text-sm text-muted">
            {canManage ? (
              <>
                <span className="capitalize">{weekday}</span>{" "}
                <EditableText
                  value={event.date}
                  type="date"
                  label={t("event.changeDate")}
                  onSave={(date) => (date ? patchEvent({ name: event.name, date }) : false)}
                />
              </>
            ) : (
              <span className="capitalize">{longDate}</span>
            )}
          </span>
          {/* With words, unlike the app's other view toggles (ui/view-toggle.tsx): these are two different things, the
              night's figures and how they got there, and as bare icons the second read as another way to draw the first. */}
          <ViewToggle
            labels
            aria-label={t("event.view.label")}
            value={view}
            options={[
              { value: "sheet", label: t("event.view.sheet"), icon: IconViewTable },
              { value: "changes", label: t("event.view.changes"), icon: IconList },
            ]}
            onChange={setView}
          />
          {canManage && (
            <Menu
              label={t("event.actions")}
              iconOnly
              variant="ghost"
              size="sm"
              icon={<IconDots className="size-4" />}
            >
              <MenuItem onClick={remove} className="text-danger hover:bg-danger-soft">
                <IconTrash className="size-4 shrink-0" />
                {t("event.remove")}
              </MenuItem>
            </Menu>
          )}
        </>
      }
    >
      {view === "changes" ? (
        <Card className="overflow-hidden">
          <ChangeFeed changes={changes} scope="event" />
          <div className="border-t border-border px-inset py-3">
            <Link href={href(`/history?event=${event.id}`)} className="text-sm font-medium link">
              {t("event.movements", { count: event.entries })}
            </Link>
          </div>
        </Card>
      ) : (
        <>
          <Card ref={cardRef}>
            {/* Search, scan and add, pinned with the column head below so they are at hand down a
                long sheet. Under whatever the shell pins (--sticky-top, app-shell.tsx). */}
            <div
              ref={toolsRef}
              // 0.5rem below the band when pinned, the gap filled with the page (`before:`) so rows
              // do not show between. The toolbar itself is square and the page's colour, and the
              // white rounded panel with its border is drawn under its content (`after:`, -z inside
              // its own stacking context), so no row shows through outside the rounded corners.
              // Laid over the card's border (-m-px): framed when pinned, the card's top at rest.
              className="sticky top-[calc(var(--sticky-top)+0.5rem)] z-10 -mx-px -mt-px bg-canvas before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-2 before:bg-canvas after:pointer-events-none after:absolute after:inset-0 after:-z-10 after:rounded-t-panel after:border after:border-b-0 after:border-border after:bg-background"
            >
              {/* Add and scan, for whoever may book. There is no search: the sheet is one night's
                  products, short enough to read, and adding by name already finds a product. */}
              {canManage && (
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-inset py-2">
                  {/* Picking by name puts that product on the event, and an unknown name offers to
                    make it. A code the event already has, scanned, jumps to its row. */}
                  <div className="min-w-0 flex-1 sm:w-64 sm:flex-none">
                    <Combobox
                      size="sm"
                      value=""
                      onChange={add}
                      options={products
                        .filter((p) => !rows.includes(p.id))
                        .map((p) => ({ value: p.id, label: p.name }))}
                      onCreate={invent}
                      createLabel={(text) => t("event.sheet.newProduct", { name: text })}
                      placeholder={t("event.sheet.addProduct")}
                      searchPlaceholder={t("event.sheet.addSearch")}
                      aria-label={t("event.sheet.addProduct")}
                      align="left"
                    />
                  </div>
                  <Button variant="secondary" onClick={scan} title={t("event.sheet.scan")}>
                    <IconScan className="size-4" />
                    <span className="hidden sm:inline">{t("event.sheet.scanShort")}</span>
                  </Button>
                </div>
              )}
              <div className="border-b border-border px-inset md:hidden">
                <FilterTabs
                  options={CELL_KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
                  value={column}
                  onChange={setColumn}
                  fill
                  aria-label={t("event.sheet.column")}
                />
              </div>
            </div>

            {/* No CardBody: the sheet is ruled to the card's own edge, as in the voucher editor. */}
            {/* A manager's empty event still draws the head, under the toolbar that fills it. */}
            {rows.length === 0 && !canManage ? (
              <div className="px-inset py-6">
                <EmptyNote>{t("event.nothing")}</EmptyNote>
              </div>
            ) : (
              /* Scrolls sideways only where needed: on a phone the three columns fit, and from lg the
                 sheet is wide enough. There it is no scroll box (`overflow-visible`), so the head
                 can stick to the page; between md and lg it scrolls and the head stays put. */
              <TableScroll
                minWidth="min-w-0 md:min-w-[36rem]"
                className="max-md:overflow-visible lg:overflow-visible"
              >
                {/* table-fixed: header percentages decide the columns, so a long name cannot push them. */}
                <table className="w-full table-fixed border-collapse text-sm">
                  {/* Pinned under the toolbar (--sheet-tools) and whatever the shell pins
                      (--sticky-top, app-shell.tsx). A collapsed border stays behind with the
                      table, so the rule under the head is a shadow. */}
                  <thead className="sticky top-[calc(var(--sticky-top)+0.5rem+var(--sheet-tools,0px))] z-10">
                    <tr className="divide-x divide-border border-b border-border bg-surface text-xs text-muted [&>th]:shadow-[inset_0_-1px_0_var(--color-border)]">
                      <th className={cn(headerCell, "w-[34%] text-left")}>
                        {t("event.col.product")}
                      </th>
                      {CELL_KINDS.map((kind) => (
                        <th
                          key={kind}
                          className={cn(
                            headerCell,
                            "w-[15%]",
                            kind !== column && "hidden md:table-cell",
                          )}
                        >
                          {t(`kind.${kind}`)}
                        </th>
                      ))}
                      <th className={cn(headerCell, "w-[21%]")}>{t("event.col.sold")}</th>
                    </tr>
                  </thead>

                  {groups.map(([group, ids]) => (
                    <Fragment key={group}>
                      <tbody>
                        {/* The type's header in ink on the full surface, so the sheet reads as its groups. A
                            spirit's own row is a fainter tint of it, which binds its rungs to it and keeps one
                            spirit apart from the next without passing for a header. */}
                        <tr className="border-y border-border bg-surface">
                          <td colSpan={span - 1} className="px-3 py-1.5">
                            <span className="flex items-center gap-2 text-sm font-semibold">
                              <CategoryMark category={byId.get(ids[0])?.category} />
                              {byId.get(ids[0])?.groupName}
                            </span>
                          </td>
                          {/* The group's cost, under Gick åt: the sum of its rows. */}
                          <td className="px-2 py-1.5 text-center text-sm font-semibold tabular-nums">
                            {groupOre(ids) > 0 && formatOreKr(groupOre(ids))}
                          </td>
                        </tr>
                      </tbody>
                      {ids.map((productId) => {
                        const product = byId.get(productId);
                        if (!product) return null;
                        const totals = nightOf(product);
                        const fault = faultOn(productId);
                        const lines = drawnLines(product);
                        const left = canManage
                          ? sheetLines(product).filter((level) => !lines.includes(level))
                          : [];
                        const isVolume = product.kind === "VOLUME";
                        const shelf = shelfOf(product);

                        return (
                          <tbody
                            key={productId}
                            className="divide-y divide-divider border-b border-border last:border-0"
                          >
                            {/* A spirit's own row carries its name and total, typing happens on the ladder below. A can's one row is both. */}
                            <tr
                              className={cn("divide-x divide-border", isVolume && "bg-surface/40")}
                            >
                              <td className="group px-2 py-1 align-middle">
                                <div className="flex items-center justify-between gap-2">
                                  {swapping === productId ? (
                                    // The name while it is being changed, in place: the row is where "which product is this" is answered.
                                    <div className="flex min-w-0 flex-1 items-center gap-1">
                                      <div className="min-w-0 flex-1">
                                        <Combobox
                                          autoFocus
                                          size="sm"
                                          value=""
                                          onChange={(toId) => swap(productId, toId)}
                                          // Never one already on the sheet (unique index on a cell) or one counted differently (a spirit's rungs have nowhere to land on a can).
                                          options={products
                                            .filter(
                                              (p) =>
                                                !rows.includes(p.id) && p.kind === product.kind,
                                            )
                                            .map((p) => ({
                                              value: p.id,
                                              label: p.name,
                                            }))}
                                          placeholder={t("event.sheet.swapTo")}
                                          searchPlaceholder={t("event.sheet.addSearch")}
                                          aria-label={t("event.sheet.swap")}
                                          align="left"
                                        />
                                      </div>
                                      <IconButton
                                        label={t("event.sheet.swapCancel")}
                                        onClick={() => setSwapping(null)}
                                      >
                                        <IconX className="size-4" />
                                      </IconButton>
                                    </div>
                                  ) : (
                                    // The name and what the cellar holds, on one line from md with the count at the
                                    // right as on the rungs below (a long name truncates, the count does not). On a
                                    // phone the column is too narrow for both, so the count goes under the name.
                                    <span className="min-w-0 flex-1 md:flex md:flex-wrap md:items-baseline md:gap-x-2">
                                      <Link
                                        href={href(`/${productId}`)}
                                        className="block truncate font-medium hover:underline md:min-w-0 md:flex-1"
                                      >
                                        {product.name}
                                      </Link>
                                      {/* A can's count only. A spirit's shelf is on its rungs below, and a summary
                                          here read as a second, different count of the same bottles. */}
                                      {!isVolume && (
                                        <span className="block truncate text-xs tabular-nums text-muted md:shrink-0">
                                          {t("holding.unit", { units: shelf.sealed })}
                                        </span>
                                      )}
                                      {/* A mark, not a line: a sentence under the name made the row taller. The
                                          sentence itself is the red cell's tooltip and the save bar's status. */}
                                      {fault && (
                                        <span
                                          title={t(`fault.${fault}`)}
                                          className="hidden shrink-0 self-center text-danger md:inline-flex"
                                        >
                                          <IconAlert className="size-3.5" />
                                          <span className="sr-only">{t(`fault.${fault}`)}</span>
                                        </span>
                                      )}
                                    </span>
                                  )}
                                  {/* Row-level actions in a menu, icon only: forty rows with a word each would bury the products. */}
                                  {canManage && swapping !== productId && (
                                    <Menu
                                      label={t("event.sheet.rowActions")}
                                      iconOnly
                                      variant="ghost"
                                      size="xs"
                                      icon={<IconDots className="size-4" />}
                                      className="shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 md:opacity-100"
                                    >
                                      <MenuItem onClick={() => setSwapping(productId)}>
                                        <IconSwap className="size-4 shrink-0 text-muted" />
                                        {t("event.sheet.swap")}
                                      </MenuItem>
                                      {/* Takes a product off the event entirely: removes its rows rather than zeroing them, since a wrong product is no movement. */}
                                      <MenuItem
                                        onClick={() => drop(productId)}
                                        className="text-danger hover:bg-danger-soft"
                                      >
                                        <IconTrash className="size-4 shrink-0" />
                                        {t("event.sheet.remove")}
                                      </MenuItem>
                                    </Menu>
                                  )}
                                </div>
                              </td>

                              {CELL_KINDS.map((kind) => (
                                <td
                                  key={kind}
                                  className={cn(
                                    "p-0 align-middle",
                                    kind !== column && "hidden md:table-cell",
                                  )}
                                >
                                  {!isVolume && cellFor(product, kind, lines[0])}
                                </td>
                              ))}

                              <td className="px-2 py-1.5 text-center align-middle font-medium tabular-nums">
                                {/* What it cost leads, as the event list sums it (lib/stock/event.ts
                                    `soldValue`), and the quantity follows it on the same line, so the
                                    row stays the 32px of its boxes. A product with no cost yet shows
                                    only its quantity. */}
                                {soldOre(product, totals.sold) > 0 ? (
                                  <span className="whitespace-nowrap">
                                    {formatOreKr(soldOre(product, totals.sold))}
                                    <span className="ml-1.5 text-xs font-normal text-muted">
                                      {product.kind === "VOLUME"
                                        ? amount(product.kind, totals.sold)
                                        : t("holding.unit", { units: totals.sold })}
                                    </span>
                                  </span>
                                ) : (
                                  amount(product.kind, totals.sold)
                                )}
                              </td>
                            </tr>

                            {isVolume &&
                              lines.map((level) => (
                                <tr key={level} className="divide-x divide-border">
                                  {/* The rung as the bottle it stands for, and how many of those the night found on the shelf. */}
                                  <td className="py-1 pl-4 pr-2 align-middle">
                                    <span className="flex items-center gap-1.5 text-xs text-muted">
                                      <Bottle level={level === WHOLE ? 100 : level} />
                                      <span className="text-foreground">{rungName(level)}</span>
                                      <span className="ml-auto truncate tabular-nums">
                                        {t("event.sheet.onShelf", {
                                          count: available(product, level),
                                        })}
                                      </span>
                                    </span>
                                  </td>
                                  {CELL_KINDS.map((kind) => (
                                    <td
                                      key={kind}
                                      className={cn(
                                        "p-0 align-middle",
                                        kind !== column && "hidden md:table-cell",
                                      )}
                                    >
                                      {cellFor(product, kind, level)}
                                    </td>
                                  ))}
                                  <td />
                                </tr>
                              ))}

                            {/* The rungs left out, as small buttons under the ladder. Only the first column: the row is a way in, not a line of figures. */}
                            {left.length > 0 && (
                              <tr>
                                <td className="py-0.5 pl-4 pr-2">
                                  <span className="flex flex-wrap items-center gap-x-3 text-xs">
                                    {left.map((level) => (
                                      <button
                                        key={level}
                                        type="button"
                                        onClick={() => showLevel(productId, level)}
                                        title={t("event.sheet.showLevel", { level })}
                                        aria-label={t("event.sheet.showLevel", { level })}
                                        className="rounded text-muted hover:text-foreground"
                                      >
                                        + {rungName(level)}
                                      </button>
                                    ))}
                                  </span>
                                </td>
                                <td colSpan={span - 1} />
                              </tr>
                            )}
                          </tbody>
                        );
                      })}
                    </Fragment>
                  ))}

                  {/* The whole night: the figure the occasions list shows. */}
                  {rows.length > 0 && (
                    <tfoot>
                      <tr className="border-t border-border bg-surface/60 font-medium">
                        <td colSpan={span - 1} className="px-2 py-1.5">
                          {t("event.sheet.total")}
                        </td>
                        <td className="px-2 py-1.5 text-center tabular-nums">
                          {formatOreKr(groupOre(rows))}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </TableScroll>
            )}

            {canManage && (
              // Pinned to the foot of the window once something is typed, so unsaved figures are never out of sight on a long sheet.
              // As the toolbar at the top: 0.5rem off the edge when pinned, the gap filled with the page (`after:`) so rows do
              // not show beneath. Pinned, the bar itself is square and the page's colour, and the white rounded panel with its
              // border is drawn under its content (`before:`, -z inside the bar's own stacking context), so no row shows
              // through outside the rounded corners. Laid over the card's border (-m-px).
              <CardFooterBar
                className={cn(
                  // Important, as the two below: CardFooterBar sets its own border colour, `sticky` and `bottom-0`.
                  "border-border!",
                  changed.length === 0
                    ? "static!"
                    : "bottom-2! -mx-px -mb-px rounded-none! border-0! bg-canvas! before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-b-panel before:border before:border-border before:bg-background after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-canvas",
                )}
              >
                {/* What is wrong, said here rather than under the row: the fault of the cell with the caret, else the
                    first one, after the product it is on. The count follows, muted. */}
                {shownFault ? (
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
                    <IconAlert className="size-4 shrink-0 text-danger" />
                    <span className="min-w-0 truncate text-danger">
                      {byId.get(refOf(shownFault[0]).productId)?.name}:{" "}
                      {t(`fault.${shownFault[1]}`)}
                    </span>
                    <span className="shrink-0 text-muted">
                      {t("event.sheet.unsavedWithFaults", {
                        count: changed.length,
                        faults: faults.size,
                      })}
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-muted">
                    {changed.length === 0
                      ? t("event.sheet.nothingToSave")
                      : t("event.sheet.unsaved", { count: changed.length })}
                  </span>
                )}
                <div className="flex items-center gap-2">
                  {changed.length > 0 && (
                    <Button variant="secondary" onClick={discard} disabled={pending !== null}>
                      {t("event.sheet.discard")}
                    </Button>
                  )}
                  {/* Faulty cells are skipped, so one bad figure cannot block the rest. */}
                  <Button
                    onClick={save}
                    disabled={changed.every((k) => faults.has(k))}
                    loading={pending === "save"}
                  >
                    <IconCheck className="size-4" />
                    {t("event.sheet.save")}
                  </Button>
                </div>
              </CardFooterBar>
            )}
          </Card>
        </>
      )}

      {overlay}
    </PageShell>
  );
}
