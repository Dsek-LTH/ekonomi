"use client";

// The lagerbokföring itself, newest first: a row per thing that happened (lib/stock/log-groups.ts), its products under it. Read-only: registering lives on the event (/stock/events/[id]) and the product.
// Both dates are on the row, the day it happened and the day it was written down, since the gap is what gets asked about.
// Filters (product, kind, dates) are narrowed on the server and live in the URL.
import type { StockTraits } from "@/lib/stock/stocks";
import { useStock } from "@/components/stock/stock-context";
import { useMemo, useState } from "react";
import { useOwnLocation } from "@/components/shell/page-location";
import { useProgressRouter } from "@/components/shell/route-progress";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { IconX } from "@/components/ui/icons";
import { Card } from "@/components/ui/card";
import { ClientDataTable } from "@/components/ui/client-data-table";
import type { Column } from "@/components/ui/data-table";
import { ExpandToggle } from "@/components/ui/expand-toggle";
import { cn } from "@/lib/ui/utils";
import {
  useTableControls,
  useUrlDraft,
  wholeOrEmpty,
  type ClientControls,
} from "@/lib/data/use-list-query";
import type { StockLogRowDto } from "@/lib/data/stock";
import { changedLevels, groupLog, movedQty, type StockLogGroup } from "@/lib/stock/log-groups";
import type { StockEntryKind } from "@/lib/domain/types";
import { formatOreKr, formatSigned } from "@/lib/ui/format";

const KINDS: StockEntryKind[] = [
  "PURCHASE",
  "SUPPLIER_RETURN",
  "CHECKOUT",
  "RETURN",
  "WASTE",
  "SPOILAGE",
  "ISSUE",
  "WITHDRAWAL",
  "COUNT",
  "CORRECTION",
];

/** The kinds a stock can hold: nights are the bar's, moves to places and the board's withdrawals the café's. */
const kindsOf = (traits: StockTraits): StockEntryKind[] =>
  KINDS.filter((k) =>
    k === "CHECKOUT" || k === "WASTE"
      ? traits.usesEvents
      : k === "RETURN"
        ? traits.usesEvents || traits.usesPlaces
        : k === "ISSUE"
          ? traits.usesPlaces
          : k === "WITHDRAWAL"
            ? traits.allowsBoardWithdrawals
            : true,
  );

/** Colour carries direction, not kind: in is in, whatever it was called. */
const toneFor = (n: number) => (n > 0 ? "text-success" : n < 0 ? "text-foreground" : "text-muted");

export default function StockLogClient({
  log,
  products,
  places,
  boardLinked,
  filter,
  eventName,
}: {
  log: StockLogRowDto[];
  products: { id: string; name: string }[];
  /** The stock's places, for the filter. Empty in a stock without them. */
  places: { id: string; name: string }[];
  /** The reader may open everybody's board tab, so a withdrawal links to the member's. */
  boardLinked: boolean;
  filter: {
    productIds: string[];
    kinds: StockEntryKind[];
    eventId?: string;
    placeIds: string[];
    from?: string;
    to?: string;
  };
  /** The night the log is narrowed to, by name. Null when it is gone, or none is asked for. */
  eventName: string | null;
}) {
  const t = useTranslations("stock");
  const { href, traits } = useStock();
  const router = useProgressRouter();
  const { params } = useOwnLocation();
  const local = useTableControls();
  // Opens every row's products at once, for reading the log line by line.
  const [showAll, setShowAll] = useState(false);

  // The filters live in the URL, not state, so a filtered view can be linked: several values in one comma-separated
  // parameter (`?kind=PURCHASE,COUNT`), narrowed on the server. Everything in one write, since each is a navigation.
  const setParams = (values: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    local.setPage(0);
    const search = next.toString();
    router.replace(href("/history") + (search ? `?${search}` : ""), { scroll: false });
  };
  const [dateFrom, setDateFrom] = useUrlDraft(filter.from ?? "", (from) => setParams({ from }), {
    ready: wholeOrEmpty,
  });
  const [dateTo, setDateTo] = useUrlDraft(filter.to ?? "", (to) => setParams({ to }), {
    ready: wholeOrEmpty,
  });
  // The table's filter panel holds every dropdown's picks in one list, so each value names its parameter.
  const picked = { product: filter.productIds, kind: filter.kinds, place: filter.placeIds };
  const controls: ClientControls = {
    ...local,
    picks: Object.entries(picked).flatMap(([key, ids]) => ids.map((id) => `${key}:${id}`)),
    setPicks: (picks) =>
      setParams(
        Object.fromEntries(
          Object.keys(picked).map((key) => [
            key,
            picks
              .filter((v) => v.startsWith(`${key}:`))
              .map((v) => v.slice(key.length + 1))
              .join(","),
          ]),
        ),
      ),
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    clearFilters: () => setParams({ product: "", kind: "", place: "", from: "", to: "" }),
  };
  // No predicates: the server has already narrowed the rows.
  const filters = [
    {
      label: t("log.filter.product"),
      options: products.map((p) => ({ value: `product:${p.id}`, label: p.name })),
    },
    {
      label: t("log.filter.kind"),
      options: kindsOf(traits).map((k) => ({ value: `kind:${k}`, label: t(`kind.${k}`) })),
    },
    ...(places.length > 0
      ? [
          {
            label: t("log.filter.place"),
            options: places.map((p) => ({ value: `place:${p.id}`, label: p.name })),
          },
        ]
      : []),
  ];

  const groups = useMemo(() => groupLog(log), [log]);

  /** What happened, in words: the kind, with the place it went to or who on the board took it. */
  const whatOf = ({ head }: StockLogGroup) => {
    if (head.eventId) return head.tagName ?? t("log.duringTheNight");
    const kind = head.kind ? t(`kind.${head.kind}`) : t("log.duringTheNight");
    const who = head.placeName ?? head.memberName;
    return who ? `${kind} - ${who}` : kind;
  };
  const whatHref = ({ head }: StockLogGroup) =>
    head.eventId
      ? href(`/events/${head.eventId}`)
      : head.memberId && boardLinked
        ? `/board/invoices/${head.memberId}`
        : null;

  // A row is one thing that happened, and what it did to each product is under it. On a phone it is "what, when, how much".
  const columns: Column<StockLogGroup>[] = [
    {
      key: "date",
      header: t("log.col.date"),
      className: "tabular-nums whitespace-nowrap",
      value: (g) => g.head.occurredAt,
      sortable: true,
      dateRange: true,
      mobile: "meta",
      mobileOrder: 1,
      cell: (g) => g.head.occurredAt,
    },
    {
      key: "kind",
      header: t("log.col.kind"),
      value: (g) => `${whatOf(g)} ${g.head.note ?? ""}`,
      sortable: true,
      searchable: true,
      mobile: "title",
      mobileCell: whatOf,
      cell: (g) => {
        const to = whatHref(g);
        return (
          <span className="min-w-0">
            {to ? (
              <Link href={to} className="font-medium hover:underline">
                {whatOf(g)}
              </Link>
            ) : (
              <span className="font-medium">{whatOf(g)}</span>
            )}
            {g.head.eventId && (
              <span className="block text-xs text-muted">{t("log.col.event")}</span>
            )}
            {g.head.note && <span className="block text-xs text-muted">{g.head.note}</span>}
          </span>
        );
      },
    },
    {
      key: "products",
      header: t("log.col.products"),
      value: (g) => g.lines.map((l) => l.productName).join(", "),
      searchable: true,
      mobile: "meta",
      mobileOrder: 2,
      mobileCell: (g) =>
        g.lines.length === 1
          ? g.lines[0]!.productName
          : t("log.productCount", { count: g.lines.length }),
      cell: (g) => <ProductsCell group={g} />,
    },
    {
      key: "value",
      header: t("log.col.value"),
      align: "right",
      className: "tabular-nums whitespace-nowrap",
      value: (g) => g.valueDeltaOre,
      sortable: true,
      mobile: "trailing",
      cell: (g) => <Value ore={g.valueDeltaOre} />,
    },
    {
      key: "actor",
      header: t("log.col.actor"),
      className: "text-muted",
      value: (g) => g.actorNames.join(", "),
      sortable: true,
      searchable: true,
      mobile: "hide",
      from: "lg",
      cell: (g) => g.actorNames.join(", "),
    },
    {
      key: "recorded",
      header: t("log.col.recorded"),
      className: "tabular-nums whitespace-nowrap text-muted",
      value: (g) => g.head.recordedAt,
      sortable: true,
      mobile: "hide",
      cell: (g) => g.head.recordedAt,
    },
    {
      key: "expense",
      header: t("log.expense"),
      className: "whitespace-nowrap",
      value: (g) => g.head.expenseReference ?? "",
      searchable: true,
      mobile: "hide",
      hidden: !log.some((r) => r.expenseId),
      cell: ({ head }) =>
        head.expenseId && (
          <Link href={`/expenses/${head.expenseId}`} className="link">
            {head.expenseReference ?? t("log.expense")}
          </Link>
        ),
    },
  ];

  return (
    // No back link: the log is one of Lager's tabs.
    <PageShell title={t("history.title")} width="wide">
      <Card>
        {/* No header: the title names the log. */}
        <ClientDataTable
          columns={columns}
          rows={groups}
          controls={controls}
          rowKey={(g) => g.id}
          searchPlaceholder={t("log.searchPlaceholder")}
          filter={filters}
          action={
            <>
              {/* Arrived at from a night, not picked here, so it is shown only while it holds, and pressed away. */}
              {filter.eventId && (
                <Button
                  variant="secondary"
                  className="min-w-0"
                  onClick={() => setParams({ event: "" })}
                  title={t("log.filter.clearEvent")}
                >
                  <span className="truncate">{eventName ?? t("log.filter.event")}</span>
                  <IconX className="size-4" aria-label={t("log.filter.clearEvent")} />
                </Button>
              )}
              <ExpandToggle open={showAll} onToggle={() => setShowAll((on) => !on)}>
                {t("log.showAll")}
              </ExpandToggle>
            </>
          }
          // A lone product with nothing more to say is all on its row already.
          expansion={(g) =>
            g.lines.length > 1 || changedLevels(g.lines).length > 0 ? (
              <Lines lines={g.lines} />
            ) : null
          }
          // Open while searching too: the product searched for may be one of those the row only counts.
          expandAll={showAll || controls.query.trim() !== ""}
          empty={t("log.empty")}
        />
      </Card>
    </PageShell>
  );
}

function Value({ ore }: { ore: number }) {
  return ore === 0 ? (
    <span className="text-muted">-</span>
  ) : (
    <span className={toneFor(ore)}>{formatOreKr(ore, { sign: true })}</span>
  );
}

function Quantity({ n }: { n: number }) {
  return n === 0 ? (
    <span className="text-muted">-</span>
  ) : (
    <span className={toneFor(n)}>{formatSigned(n)}</span>
  );
}

/** How many names a row gives before it counts the rest. */
const NAMED = 2;

/** The products of a row: a lone one with how many, else the first names and how many more. */
function ProductsCell({ group: { lines } }: { group: StockLogGroup }) {
  const t = useTranslations("stock");
  const { href } = useStock();
  if (lines.length === 1) {
    const line = lines[0]!;
    return (
      <>
        <Link href={href(`/${line.productId}`)} className="hover:underline">
          {line.productName}
        </Link>
        <span className="ml-2 tabular-nums">
          <Quantity n={movedQty(line)} />
        </span>
      </>
    );
  }
  const more = lines.length - NAMED;
  return (
    <>
      {lines
        .slice(0, NAMED)
        .map((l) => l.productName)
        .join(", ")}
      {more > 0 && <span className="text-muted"> {t("log.more", { count: more })}</span>}
    </>
  );
}

const FIGURE = "w-16 py-1.5 pl-3 text-right tabular-nums whitespace-nowrap";

/**
 * What a row changed for each product, as a table: whole ones, opened bottles by level, and the value. The difference
 * only: what went out and came back is on the event. Only the levels that changed get a column.
 */
function Lines({ lines }: { lines: StockLogRowDto[] }) {
  const t = useTranslations("stock");
  const { href } = useStock();
  const levels = changedLevels(lines);
  return (
    <div className="overflow-x-auto py-1">
      <table className="text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="min-w-40 py-1.5 font-medium md:w-64">{t("log.col.product")}</th>
            <th className={cn(FIGURE, "font-medium")}>
              {levels.length > 0 ? t("log.col.whole") : t("log.col.units")}
            </th>
            {levels.map((level) => (
              <th key={level} className={cn(FIGURE, "font-medium")}>
                {t("event.level.rung", { level })}
              </th>
            ))}
            <th className={cn(FIGURE, "w-28 font-medium")}>{t("log.col.value")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-divider border-t border-divider">
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="py-1.5">
                <Link href={href(`/${line.productId}`)} className="hover:underline">
                  {line.productName}
                </Link>
              </td>
              <td className={FIGURE}>
                <Quantity n={movedQty(line)} />
              </td>
              {levels.map((level) => (
                <td key={level} className={FIGURE}>
                  <Quantity n={line.open[level]} />
                </td>
              ))}
              <td className={FIGURE}>
                <Value ore={line.valueDeltaOre} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
