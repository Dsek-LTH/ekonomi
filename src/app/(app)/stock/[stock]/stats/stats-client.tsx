"use client";

// The shelf as a period: what it was worth, and per product what went through it (report-card.tsx), read off the same log as the list.
// Laid out like Utfall & rapporter: what the figures are of in a panel on the left (the same period picker, then type,
// tag and place), the figures beside it. On a phone the panel stacks above.
import { IconChart, IconViewTable } from "@/components/ui/icons";
import { useStock } from "@/components/stock/stock-context";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";

import { useNotify } from "@/components/shell/notifications";
import { PageShell } from "@/components/page-shell";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { MultiCombobox } from "@/components/ui/combobox";
import { PlainButton } from "@/components/ui/button";
import { PanelField, PanelRow, PanelTools, PeriodRow } from "@/components/report-panel";
import { periodOptions, type PeriodYear } from "@/lib/ui/period";
import { ReportCard } from "./report-card";
import { MenuItem } from "@/components/ui/menu";
import { stockReportCsv } from "@/lib/stock/report-csv";
import { downloadBlob, downloadCsv } from "@/lib/ui/csv";
import { StockValueChart } from "@/components/stock/value-chart";
import type { PlaceTotals, StockStats } from "@/lib/data/stock-stats";
import { groupColor } from "@/lib/ui/chart-colors";
import { cn } from "@/lib/ui/utils";
import { useFormat } from "@/lib/ui/use-format";
import { formatOreKr } from "@/lib/ui/format";

export default function StockStatsClient({
  stats,
  from,
  to,
  year,
  groups,
  tags,
  places,
  inUnits,
  byProduct,
}: {
  stats: StockStats;
  /** The period shown, as the server settled it: the header's räkenskapsår while nobody has picked one. */
  from: string;
  to: string;
  /** The header's räkenskapsår, which the period picker names its periods in. Null before Fortnox has been synced. */
  year: PeriodYear | null;
  /** The product types the page is narrowed to, by group id. */
  groups: string[];
  tags: string[];
  /** The places the page is narrowed to, by id. */
  places: string[];
  /** The table opens on units rather than kronor. */
  inUnits: boolean;
  /** The page opens on every product rather than the summary. */
  byProduct: boolean;
}) {
  const t = useTranslations("stock");
  const { href, stock } = useStock();
  const statsPath = href("/stats");
  const router = useRouter();

  const locale = useLocale();
  const tPeriod = useTranslations("common.period");
  const { date } = useFormat();
  // The reader typed a date: the picker says "Anpassat intervall" even where the dates happen to match a month.
  const [custom, setCustom] = useState(false);
  const notify = useNotify();
  const [drawing, setDrawing] = useState(false);

  const [units, setUnits] = useState(inUnits);
  const [products, setProducts] = useState(byProduct);
  // Back and Forward bring another address's view: follow it, during render so no stale frame is drawn.
  const [asked, setAsked] = useState({ inUnits, byProduct });
  if (asked.inUnits !== inUnits || asked.byProduct !== byProduct) {
    setAsked({ inUnits, byProduct });
    setUnits(inUnits);
    setProducts(byProduct);
  }

  type Asked = {
    from: string;
    to: string;
    groups: string[];
    tags: string[];
    places: string[];
    units: boolean;
    products: boolean;
  };
  /** The page's address, with `next` changed. Every filter is a parameter; empty means absent. */
  function params(next: Partial<Asked> = {}): string {
    const now = { from, to, groups, tags, places, units, products, ...next };
    const p = new URLSearchParams();
    // Always both ends: the movements tab reads an absent date as "no limit", not as the year.
    if (now.from) p.set("from", now.from);
    if (now.to) p.set("to", now.to);
    if (now.groups.length) p.set("groups", now.groups.join(","));
    if (now.tags.length) p.set("tags", now.tags.join(","));
    if (now.places.length) p.set("place", now.places.join(","));
    if (now.units) p.set("unit", "units");
    if (now.products) p.set("view", "products");
    return p.toString();
  }
  const ask = (next: Partial<Asked>) => {
    const q = params(next);
    router.push(q ? `${statsPath}?${q}` : statsPath);
  };
  // The figures are already here whichever way they are drawn, so the address follows without asking the server again.
  const redraw = (next: { units?: boolean; products?: boolean }) => {
    if (next.units !== undefined) setUnits(next.units);
    if (next.products !== undefined) setProducts(next.products);
    window.history.replaceState(null, "", `${statsPath}?${params(next)}`);
  };

  /** The view on screen as a PDF, same period and filters. */
  async function exportPdf() {
    setDrawing(true);
    try {
      const res = await fetch(`/api/stock/stats/report?stock=${stock}&${params()}`);
      if (!res.ok) throw new Error(String(res.status));
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
      downloadBlob(name ?? "lagerrapport.pdf", await res.blob());
    } catch {
      notify.error(t("stats.report.pdfFailed"));
    } finally {
      setDrawing(false);
    }
  }

  /** The table on screen as a sheet. */
  const exportCsv = () =>
    downloadCsv(
      `lagerrapport-${stock}-${from}--${to}.csv`,
      stockReportCsv(stats.report, {
        inUnits: units,
        byProduct: products,
        t: (key) => t(`stats.report.${key}` as Parameters<typeof t>[0]),
      }),
    );

  /** The stock's product types as the charts draw them: named, and coloured by their place in the list. */
  const series = stats.groups.map((g, i) => ({ id: g.id, name: g.name, color: groupColor(g, i) }));

  const narrowed = groups.length > 0 || tags.length > 0;
  // The period is not a filter: Rensa keeps it.
  const clear =
    narrowed || places.length > 0 ? () => ask({ groups: [], tags: [], places: [] }) : undefined;

  const choice = year
    ? periodOptions(
        year,
        { from, to, custom },
        { wholeYear: tPeriod("wholeYear"), custom: tPeriod("custom"), locale },
      )
    : null;
  const period = choice
    ? {
        options: choice.options,
        value: choice.value,
        onPick: (v: string) => {
          const range = choice.rangeOf(v);
          if (!range) {
            setCustom(true);
            return;
          }
          setCustom(false);
          ask(range);
        },
        onManual: () => setCustom(true),
      }
    : undefined;

  return (
    <PageShell title={t("stats.title")} width="wide">
      <div className="space-y-5 lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0">
        {/* Stays in view down the figures, held where it starts: the page's own top padding (pt-6, app-shell.tsx). */}
        <aside className="lg:sticky lg:top-[calc(var(--sticky-top,0px)+1.5rem)]">
          <PanelTools
            view={products ? "products" : "summary"}
            onView={(v) => redraw({ products: v === "products" })}
            viewLabel={t("stats.view.label")}
            views={[
              { value: "summary", label: t("stats.view.summary"), icon: IconChart },
              { value: "products", label: t("stats.view.products"), icon: IconViewTable },
            ]}
            exporting={drawing}
          >
            <MenuItem onClick={exportPdf}>{t("stats.report.pdf")}</MenuItem>
            {stats.report.groups.length > 0 && (
              <MenuItem onClick={exportCsv}>{t("stats.report.csv")}</MenuItem>
            )}
          </PanelTools>
          <Card>
            <PeriodRow from={from || null} to={to || null} onRange={ask} period={period} />
            <PanelRow>
              <PanelField label={t("filterCategory")}>
                <MultiCombobox
                  size="sm"
                  options={series.map((s) => ({ value: s.id, label: s.name }))}
                  values={groups}
                  onChange={(picked) => ask({ groups: picked })}
                  placeholder={t("filterCategory")}
                  aria-label={t("filterCategory")}
                />
              </PanelField>
              <PanelField label={t("filterTag")}>
                <MultiCombobox
                  size="sm"
                  options={stats.tags.map((tag) => ({ value: tag, label: tag }))}
                  values={tags}
                  onChange={(next) => ask({ tags: next })}
                  placeholder={t("filterTag")}
                  emptyText={t("products.field.tagsNone")}
                  aria-label={t("filterTag")}
                />
              </PanelField>
            </PanelRow>
            {stats.places.length > 0 && (
              <PanelRow>
                <PanelField label={t("log.filter.place")}>
                  <MultiCombobox
                    size="sm"
                    options={stats.places.map((p) => ({ value: p.id, label: p.name }))}
                    values={places}
                    onChange={(next) => ask({ places: next })}
                    placeholder={t("log.filter.allPlaces")}
                    clearLabel={t("log.filter.allPlaces")}
                    aria-label={t("log.filter.place")}
                  />
                </PanelField>
              </PanelRow>
            )}
          </Card>
        </aside>

        <div className="min-w-0 space-y-5">
          {!products && (
            <Card>
              <CardHeader title={t("stats.valueTitle")} />
              <CardBody className="space-y-4">
                {/* What the shelf is worth at the end of the period. */}
                <div className="min-w-0">
                  <p className="text-xs text-muted">
                    {stats.asOf
                      ? t("stats.valueOn", { date: date(stats.asOf) })
                      : t("stats.valueNow")}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {formatOreKr(stats.valueOre)}
                  </p>
                  {narrowed && (
                    <p className="mt-0.5 text-sm text-muted">
                      {t("stats.valueOfWhole", { whole: formatOreKr(stats.wholeShelfOre) })}
                    </p>
                  )}
                </div>
                <StockValueChart points={stats.points} series={series} />
              </CardBody>
            </Card>
          )}

          <ReportCard
            report={stats.report}
            colors={new Map(series.map((s) => [s.id, s.color]))}
            inUnits={units}
            onUnits={(on) => redraw({ units: on })}
            byProduct={products}
            onClear={clear}
            onGroup={(id) => {
              setProducts(true);
              ask({ groups: [id], products: true });
            }}
          />

          {!products && stats.places.length > 0 && (
            <PlacesCard
              places={stats.places}
              selected={places}
              onPick={(id) => ask({ places: places.length === 1 && places[0] === id ? [] : [id] })}
            />
          )}
        </div>
      </div>
    </PageShell>
  );
}

/** Each place's net for the period: what it took less what it brought back. A row narrows the page to it. */
function PlacesCard({
  places,
  selected,
  onPick,
}: {
  places: PlaceTotals[];
  selected: string[];
  onPick: (id: string) => void;
}) {
  const t = useTranslations("stock");
  return (
    <Card>
      <CardHeader title={t("stats.placesTitle")} />
      <ul className="divide-y divide-divider border-t border-border">
        {places.map((p) => {
          const on = selected.includes(p.id);
          return (
            <li key={p.id}>
              <PlainButton
                aria-pressed={on}
                onClick={() => onPick(p.id)}
                className={cn(
                  "flex w-full items-center gap-3 px-inset py-2.5 text-left text-sm hover:bg-hover",
                  on && "bg-accent-soft hover:bg-accent-soft",
                )}
              >
                <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                <span className="hidden text-muted tabular-nums sm:inline">
                  {p.costCenterCode ?? t("places.defaultCostCenter")}
                </span>
                <span className="w-16 text-right tabular-nums text-muted">
                  {t("places.units", { units: p.taken.units - p.returned.units })}
                </span>
                <span className="w-24 text-right font-medium tabular-nums">
                  {formatOreKr(p.taken.valueOre - p.returned.valueOre)}
                </span>
              </PlainButton>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
