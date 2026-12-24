"use client";

// The period as a table that adds up: what was held, what happened to it, what is left. The summary has a row per
// product type. By product, each type has its products under it, and sorting by a figure makes one list of them all
// (what sold the most).
// The card's own width decides how many columns there is room for. Where there is not, a row opens to the rest.
import { Fragment, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useStock } from "@/components/stock/stock-context";
import { Button, PlainButton } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyNote } from "@/components/ui/empty-state";
import { IconBox, IconChevronRight, IconIncome, IconX } from "@/components/ui/icons";
import { ViewToggle } from "@/components/ui/view-toggle";
import type { ReportColumn, ReportFigures, StockReport } from "@/lib/stock/report";
import { formatNumber, formatOreKr } from "@/lib/ui/format";
import { HEAD_ROW, TD, TH } from "@/lib/ui/table-style";
import { cn } from "@/lib/ui/utils";

/** The figures a narrow card keeps on the row. */
const NARROW: readonly ReportColumn[] = ["consumed", "closing", "taken", "net"];
const FIGURE = "whitespace-nowrap text-right tabular-nums";
const only = (c: ReportColumn) => !NARROW.includes(c) && "hidden @3xl:table-cell";

interface Line {
  id: string;
  name: string;
  figures: ReportFigures;
  /** Set where the row stands on its own, to mark it with its type's colour. */
  groupId?: string;
  open: { href: string } | { onClick: () => void };
}

type Sort = { column: ReportColumn; down: boolean } | null;

const toggled = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

export function ReportCard({
  report,
  colors,
  inUnits,
  onUnits,
  byProduct,
  onGroup,
  onClear,
}: {
  report: StockReport;
  /** A product type's colour in the chart above, by id. */
  colors: ReadonlyMap<string, string>;
  inUnits: boolean;
  onUnits: (on: boolean) => void;
  /** Every product, or a row per product type. */
  byProduct: boolean;
  /** Opens one type's products, from its row in the summary. */
  onGroup: (id: string) => void;
  /** Takes off the page's filters. Absent when none is on. */
  onClear?: () => void;
}) {
  const t = useTranslations("stock.stats.report");
  const { href } = useStock();
  const [sort, setSort] = useState<Sort>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

  const { columns } = report;
  const amount = (f: ReportFigures, c: ReportColumn) => (inUnits ? f[c].units : f[c].valueOre);
  const text = (f: ReportFigures, c: ReportColumn) => {
    const n = amount(f, c);
    if (n === 0) return "-";
    return inUnits ? formatNumber(n, 0, 0) : formatOreKr(n);
  };

  const at = (productId: string) => ({ href: href(`/${productId}`) });

  // Largest first, then smallest, then back to the types. By size whatever the sign, since what went out is negative.
  const sortBy = (column: ReportColumn) =>
    setSort((s) =>
      s?.column !== column ? { column, down: true } : s.down ? { column, down: false } : null,
    );
  const bySize = (a: { figures: ReportFigures }, b: { figures: ReportFigures }) => {
    if (!sort) return 0;
    const by = Math.abs(amount(b.figures, sort.column)) - Math.abs(amount(a.figures, sort.column));
    return sort.down ? by : -by;
  };
  // One list of rows: the types in the summary, or every product once a figure ranks them. Null: products by type.
  const list: Line[] | null = !byProduct
    ? report.groups
        .map((g) => ({ ...g, groupId: g.id, open: { onClick: () => onGroup(g.id) } }))
        .sort(bySize)
    : sort &&
      report.groups
        .flatMap((g) => g.products.map((p) => ({ ...p, groupId: g.id, open: at(p.id) })))
        .sort(bySize);

  const mark = (groupId: string) => (
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-mark"
      style={{ background: colors.get(groupId) }}
    />
  );

  const cells = (f: ReportFigures, className?: string) =>
    columns.map((c) => (
      <td key={c} className={cn(TD, FIGURE, only(c), className)}>
        {text(f, c)}
      </td>
    ));

  /** What a row's name opens: a product's page, or a type's products. */
  const opener = (to: Line["open"], className: string, children: string) =>
    "href" in to ? (
      <Link href={to.href} className={className}>
        {children}
      </Link>
    ) : (
      <PlainButton onClick={to.onClick} className={className}>
        {children}
      </PlainButton>
    );

  const row = (p: Line) => {
    const { groupId } = p;
    const open = opened.has(p.id);
    return (
      <Fragment key={p.id}>
        <tr className="hover:bg-hover">
          <td className={TD}>
            <span className={cn("flex min-w-0 items-center gap-2.5", !groupId && "pl-6")}>
              {groupId && mark(groupId)}
              {opener(p.open, "hidden text-left hover:underline @3xl:inline", p.name)}
              <PlainButton
                aria-expanded={open}
                onClick={() => setOpened((s) => toggled(s, p.id))}
                className="min-w-0 break-words text-left @3xl:hidden"
              >
                {p.name}
              </PlainButton>
            </span>
          </td>
          {cells(p.figures, "text-muted last:text-foreground")}
        </tr>
        {open && (
          <tr className="bg-surface @3xl:hidden">
            <td colSpan={columns.length + 1} className="px-inset py-3">
              <dl className="space-y-1">
                {columns.map((c) => (
                  <div key={c} className="flex justify-between gap-4">
                    <dt className="text-muted">{t(`col.${c}`)}</dt>
                    <dd className="tabular-nums">{text(p.figures, c)}</dd>
                  </div>
                ))}
              </dl>
              {opener(
                p.open,
                "mt-2 inline-block font-medium text-accent hover:underline",
                t("href" in p.open ? "openProduct" : "openGroup"),
              )}
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <Card className="@container">
      <CardHeader
        title={columns.includes("net") ? t("placeTitle") : t("title")}
        action={
          <div className="flex items-center gap-2">
            {onClear && (
              <Button iconOnly={t("clear")} variant="ghost" size="sm" onClick={onClear}>
                <IconX className="size-4" />
              </Button>
            )}
            <ViewToggle
              labels
              aria-label={t("show")}
              value={inUnits ? "units" : "kronor"}
              options={[
                { value: "kronor", label: t("kronor"), icon: IconIncome },
                { value: "units", label: t("units"), icon: IconBox },
              ]}
              onChange={(v) => onUnits(v === "units")}
            />
          </div>
        }
        className="pb-3"
      />
      {report.groups.length === 0 ? (
        <EmptyNote>{t("nothing")}</EmptyNote>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW}>
              <th scope="col" className={TH}>
                {byProduct ? t("product") : t("group")}
              </th>
              {columns.map((c) => {
                const active = sort?.column === c;
                return (
                  <th
                    key={c}
                    scope="col"
                    aria-sort={active ? (sort.down ? "descending" : "ascending") : "none"}
                    className={cn(TH, FIGURE, only(c))}
                  >
                    <PlainButton
                      onClick={() => sortBy(c)}
                      className="inline-flex cursor-pointer items-center"
                    >
                      {/* Before the word, so the heading still ends where its figures do. */}
                      <span
                        aria-hidden
                        className={cn(
                          "mr-1 text-[10px]",
                          active ? "text-accent" : "text-transparent",
                        )}
                      >
                        {active && !sort.down ? "▲" : "▼"}
                      </span>
                      {t(`col.${c}`)}
                    </PlainButton>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-divider border-t border-divider">
            {list
              ? list.map(row)
              : report.groups.map((g) => {
                  const open = !folded.has(g.id);
                  return (
                    <Fragment key={g.id}>
                      <tr className="bg-surface">
                        <th scope="row" className={cn(TD, "text-left font-medium")}>
                          <PlainButton
                            aria-expanded={open}
                            onClick={() => setFolded((s) => toggled(s, g.id))}
                            className="flex min-w-0 items-center gap-2.5 text-left"
                          >
                            {mark(g.id)}
                            {g.name}
                            <IconChevronRight
                              aria-hidden
                              className={cn(
                                "size-3.5 shrink-0 text-muted transition-transform",
                                open && "rotate-90",
                              )}
                            />
                          </PlainButton>
                        </th>
                        {cells(g.figures, "font-medium")}
                      </tr>
                      {open && g.products.map((p) => row({ ...p, open: at(p.id) }))}
                    </Fragment>
                  );
                })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border">
              <th scope="row" className={cn(TD, "text-left font-semibold")}>
                {t("total")}
              </th>
              {cells(report.total, "font-semibold")}
            </tr>
          </tfoot>
        </table>
      )}
    </Card>
  );
}
