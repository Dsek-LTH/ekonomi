"use client";

// Flytta: stock carried between storage and the stock's places, logged on a phone. A refill is storage to a fridge,
// a committee taking sodas for a shift is storage to its place, and what it brings back is its place to wherever it
// is put. One table, the usual products on top, a stepper each, and one button. Nothing is written until the button,
// and what is typed is kept in the browser until it has been, so a dead spot between the shelves loses nothing.
import { useMemo, useState } from "react";
import { useProgressRouter } from "@/components/shell/route-progress";
import { useTranslations } from "next-intl";

import { PinnedBar } from "@/components/action-bar";
import { PageShell } from "@/components/page-shell";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { ScanAction, Stepper } from "@/components/stock/product-stepper";
import { useProductScan } from "@/components/stock/use-product-scan";
import { useStock } from "@/components/stock/stock-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ClientDataTable } from "@/components/ui/client-data-table";
import { Combobox } from "@/components/ui/combobox";
import type { Column } from "@/components/ui/data-table";
import { DateInput, Field } from "@/components/ui/field";
import type { CreateStockMove } from "@/lib/api/schemas/stock";
import type { MoveBatchDto, MoveProductDto, StockPlaceDto } from "@/lib/data/stock";
import { useTableControls } from "@/lib/data/use-list-query";
import { useLocalDraft } from "@/lib/ui/use-local-draft";
import { isCompleteDate } from "@/lib/domain/date";
import { IconSwap, IconUndo } from "@/components/ui/icons";

/** Storage, called Mauer, in the pickers. Not a place: it is what the log's sum is, and nobody holds it. */
const STORAGE = "storage";

interface Draft {
  from: string;
  to: string;
  /** Units per product. A product at nothing is not in here. */
  qty: Record<string, number>;
  /** This submit's key, kept with the draft so a retry after a lost answer is the same submit. */
  batchId: string;
}

const newBatchId = () => crypto.randomUUID();

export default function MoveClient({
  products,
  places,
  batches,
  today,
  canCreate,
}: {
  products: MoveProductDto[];
  places: StockPlaceDto[];
  /** What this person has logged today, newest first. */
  batches: MoveBatchDto[];
  today: string;
  /** May make products: whoever keeps the stock, not everybody who holds a place. */
  canCreate: boolean;
}) {
  const t = useTranslations("stock.move");
  const { stock } = useStock();
  const router = useProgressRouter();
  const notify = useNotify();
  const { pending, mutate } = useMutation();
  const ts = useTranslations("stock.stepper");
  // No order of its own: the products come with the ones moved most on top.
  const controls = useTableControls({ pageSize: 50 });

  const firstMine = places.find((p) => p.mine)?.id ?? "";
  const [draft, setDraft] = useLocalDraft<Draft>(`stock:move:draft:${stock}`, {
    from: STORAGE,
    to: firstMine,
    qty: {},
    batchId: "",
  });
  // Not in the draft: a day kept from last time would be logged on without anybody having picked it.
  const [day, setDay] = useState(today);

  // The same rule as canMoveBetween: one end must be a place the reader holds (a keeper holds them all).
  const mine = (id: string) => places.some((p) => p.id === id && p.mine);
  const exists = (id: string) => id === STORAGE || places.some((p) => p.id === id);
  const allowed = (from: string, to: string) =>
    from !== to && exists(from) && exists(to) && (mine(from) || mine(to));
  const ends = [STORAGE, ...places.map((p) => p.id)];
  const nameOf = (id: string) =>
    id === STORAGE ? t("storage") : (places.find((p) => p.id === id)?.name ?? "");

  // A draft can name a place since archived, or one a group no longer grants. Read it through the rule.
  const from =
    exists(draft.from) && ends.some((to) => allowed(draft.from, to)) ? draft.from : STORAGE;
  const to = allowed(from, draft.to) ? draft.to : (ends.find((id) => allowed(from, id)) ?? "");

  /** What the chosen "Från" holds of a product: storage's shelf, or what the place has taken this year. */
  const maxOf = (p: MoveProductDto) => (from === STORAGE ? p.onHand : (p.taken[from] ?? 0));
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  /** Set one product's figure, held between nothing and what "Från" holds. */
  function set(id: string, units: number) {
    const product = byId.get(id);
    if (!product) return;
    const held = Math.max(0, Math.min(Math.round(units), Math.max(0, maxOf(product))));
    setDraft((d) => {
      const qty = { ...d.qty };
      if (held > 0) qty[id] = held;
      else delete qty[id];
      // The key is made with the first figure, so an untouched sheet holds none.
      return { ...d, from, to, qty, batchId: d.batchId || newBatchId() };
    });
  }

  /** A new "Från" holds different figures, so what was typed against the old one goes. */
  function pickFrom(next: string) {
    if (next === from) return;
    controls.setPage(0);
    const nextTo = allowed(next, to) ? to : (ends.find((id) => allowed(next, id)) ?? "");
    setDraft((d) => ({ ...d, from: next, to: nextTo, qty: {}, batchId: "" }));
  }

  const lines = Object.entries(draft.qty)
    .filter(([id, units]) => units > 0 && byId.has(id))
    .map(([productId, units]) => ({
      productId,
      units: Math.min(units, maxOf(byId.get(productId)!)),
    }))
    .filter((l) => l.units > 0);
  const totalUnits = lines.reduce((sum, l) => sum + l.units, 0);

  // From a place, only what it has to give back is listed.
  const offered = from === STORAGE ? products : products.filter((p) => maxOf(p) > 0);
  const unitsOf = (p: MoveProductDto) => Math.min(draft.qty[p.id] ?? 0, Math.max(0, maxOf(p)));
  const stepper = (p: MoveProductDto, compact: boolean) => (
    <Stepper
      name={p.name}
      units={unitsOf(p)}
      max={maxOf(p)}
      onChange={(units) => set(p.id, units)}
      compact={compact}
    />
  );
  const noneLeft = <span className="text-warning">{ts("noneLeft")}</span>;

  const columns: Column<MoveProductDto>[] = [
    {
      key: "product",
      header: t("col.product"),
      // The barcode too, so a typed or pasted one finds its product.
      value: (p) => `${p.name} ${p.ean ?? ""}`,
      sortable: true,
      searchable: true,
      mobile: "title",
      cell: (p) => <span className="font-medium">{p.name}</span>,
    },
    {
      key: "held",
      header: from === STORAGE ? t("col.inStorage") : t("col.at", { place: nameOf(from) }),
      align: "right",
      value: maxOf,
      sortable: true,
      mobile: "meta",
      cell: (p) => (maxOf(p) <= 0 ? noneLeft : <span className="text-muted">{maxOf(p)}</span>),
      mobileCell: (p) =>
        maxOf(p) <= 0
          ? noneLeft
          : from === STORAGE
            ? t("onHand", { units: maxOf(p) })
            : t("taken", { units: maxOf(p), place: nameOf(from) }),
    },
    {
      key: "qty",
      header: t("col.qty"),
      align: "center",
      className: "w-48",
      mobile: "actions",
      cell: (p) => stepper(p, true),
      mobileCell: (p) => stepper(p, false),
    },
  ];

  // A scanned can goes up by one, like a tap on the stepper.
  const { scan, overlay } = useProductScan({
    unknownError: t("scanUnknown"),
    canInvent: canCreate,
    onScanned: (id) => set(id, (draft.qty[id] ?? 0) + 1),
  });

  async function save() {
    if (lines.length === 0 || !to) return;
    const body: CreateStockMove = {
      stock,
      from: from === STORAGE ? null : from,
      to: to === STORAGE ? null : to,
      batchId: draft.batchId || newBatchId(),
      occurredAt: isCompleteDate(day) ? day : today,
      lines,
    };
    const done = await mutate<{ written: number }>("/api/stock/moves", {
      key: "save",
      body,
      error: t("failed"),
      refresh: false,
    });
    if (!done) return;
    // The route is kept: the next move from the same shift is most likely the same one.
    setDraft((d) => ({ ...d, qty: {}, batchId: "" }));
    setDay(today);
    notify.success(t("saved", { units: totalUnits, to: nameOf(to) }));
    router.refresh();
  }

  async function undo(batch: MoveBatchDto) {
    await mutate(`/api/stock/moves/${batch.batchId}`, {
      key: `undo:${batch.batchId}`,
      method: "DELETE",
      error: t("undoFailed"),
      success: t("undone"),
    });
  }

  const option = (id: string) => ({ value: id, label: nameOf(id) });

  return (
    <PageShell title={t("title")} width="content">
      {/* Room at the bottom for the bar that carries the button, which is docked on a phone. */}
      <div className="space-y-4 pb-28 md:pb-0">
        {places.length === 0 ? (
          <Card>
            <p className="px-inset py-6 text-center text-sm text-muted">{t("noPlaces")}</p>
          </Card>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("from")}>
              <Combobox
                value={from}
                onChange={pickFrom}
                options={ends.filter((id) => ends.some((other) => allowed(id, other))).map(option)}
                aria-label={t("from")}
                // Searchable whatever the count: a stock can have twenty places.
                searchable
                searchPlaceholder={t("searchPlace")}
              />
            </Field>
            <Field label={t("to")}>
              <Combobox
                value={to}
                onChange={(next) => setDraft((d) => ({ ...d, from, to: next }))}
                options={ends.filter((id) => allowed(from, id)).map(option)}
                aria-label={t("to")}
                // Searchable whatever the count: a stock can have twenty places.
                searchable
                searchPlaceholder={t("searchPlace")}
              />
            </Field>
          </div>
        )}

        <Card>
          <ClientDataTable
            columns={columns}
            rows={offered}
            controls={controls}
            rowKey={(p) => p.id}
            rowClassName={(p) => (unitsOf(p) > 0 ? "bg-surface/60" : undefined)}
            searchPlaceholder={t("search")}
            searchAction={<ScanAction onScan={scan} />}
            empty={
              products.length === 0
                ? t("noProducts")
                : offered.length === 0
                  ? t("nothingTaken", { place: nameOf(from) })
                  : t("noMatch")
            }
          />
        </Card>

        {batches.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-medium text-muted">{t("today")}</h2>
            <Card>
              <ul className="divide-y divide-divider">
                {batches.map((b) => (
                  <li key={b.batchId} className="flex items-start gap-3 px-inset py-3">
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="tabular-nums text-muted">
                        {new Date(b.createdAt).toLocaleTimeString("sv-SE", {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "Europe/Stockholm",
                        })}
                        {b.occurredAt !== today && ` (${b.occurredAt})`}
                        {" - "}
                        {t("route", {
                          from: b.from ?? t("storage"),
                          to: b.to ?? t("storage"),
                        })}
                      </p>
                      <p>{b.lines.map((l) => `${l.units} ${l.name}`).join(", ")}</p>
                    </div>
                    <Button
                      iconOnly={t("undo")}
                      variant="secondary"
                      loading={pending === `undo:${b.batchId}`}
                      onClick={() => undo(b)}
                    >
                      <IconUndo className="size-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        )}
      </div>

      {/* The one button, docked within a thumb's reach on a phone. */}
      <PinnedBar phone="dock">
        <div className="mx-auto flex max-w-xl items-center gap-3 md:max-w-none">
          {/* In a fixed box: the field is full width by default, and in this row it took the button's room. */}
          <div className="w-40 shrink-0">
            <DateInput
              value={day}
              max={today}
              onChange={(e) => setDay(e.target.value)}
              aria-label={t("date")}
            />
          </div>
          {/* What the button will do. A long place name ends in an ellipsis on a narrow phone. */}
          <span className="min-w-0 flex-1 truncate text-right text-sm text-muted tabular-nums">
            {lines.length === 0
              ? t("saveEmpty")
              : t("summary", { units: totalUnits, to: nameOf(to) })}
          </span>
          <Button
            className="shrink-0"
            disabled={lines.length === 0 || !to}
            loading={pending === "save"}
            onClick={save}
          >
            <IconSwap className="size-4" />
            {t("move")}
          </Button>
        </div>
      </PinnedBar>

      {overlay}
    </PageShell>
  );
}
