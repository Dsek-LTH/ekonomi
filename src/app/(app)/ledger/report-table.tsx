"use client";

// The report's grid on CSS grid: the group cards share ONE sideways scrollport, so column alignment is structural.
// From lg it also scrolls down (the page is sized to the window, see useFillViewport in ledger-client.tsx).
import { useQuery } from "@/components/shell/use-query";
import { Fragment } from "react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatSEK } from "@/lib/ui/format";
import { useFormat } from "@/lib/ui/use-format";
import { cn } from "@/lib/ui/utils";
import { formatPercent, resultTone, rowKey, rowValue, totalValue } from "./report-view";
import type {
  GroupMode,
  LedgerReport,
  ReportAccount,
  ReportFigures,
  ReportGroup,
  ReportSection,
  ResultColumn,
  RowsView,
} from "./report-types";
import { resultColumns } from "./report-types";
import { PlainButton } from "@/components/ui/button";

export interface Shape {
  isBalance: boolean;
  showComparison: boolean;
  comparisonLabel: string;
  diff: boolean; // the difference column beside the comparison
  columns: readonly ResultColumn[];
}

// One description of the columns for the whole report, as grid tracks on a custom property every grid reads.
interface ColumnSpec {
  key:
    | "account"
    | "opening"
    | "amount"
    | "closing"
    | "accumulated"
    | "prior"
    | "priorAccumulated"
    | "priorDiff"
    | "comparison"
    | "diff";
  /** A key under `ledger.col`, except `comparison`, whose heading names the
   *  thing being compared against and is built by the client. */
  label: string;
}

export function reportColumns(shape: Shape): ColumnSpec[] {
  const cols: ColumnSpec[] = [{ key: "account", label: "account" }];
  if (shape.isBalance) {
    cols.push(
      { key: "opening", label: "opening" },
      { key: "amount", label: "period" },
      { key: "closing", label: "closing" },
    );
  } else {
    for (const c of resultColumns(shape.columns)) {
      cols.push(c === "period" ? { key: "amount", label: "amount" } : { key: c, label: c });
    }
  }
  if (shape.showComparison) {
    // Already worded by the client. See `comparisonLabel` on Shape.
    cols.push({ key: "comparison", label: shape.comparisonLabel });
    if (shape.diff) cols.push({ key: "diff", label: "diff" });
  }
  return cols;
}

// Set on whatever wraps the report; everything below reads these two.
export function reportSurfaceVars(cols: ColumnSpec[]): React.CSSProperties {
  return {
    // Through --report-fig and --report-account (globals.css), which are narrower on a phone: an account and one
    // figure fit its width there, and more figures scroll beside the account column, which stays put.
    // The account is always the first column and takes the rest. Every other column is a figure.
    "--report-cols": [
      "minmax(var(--report-account), 1fr)",
      ...cols.slice(1).map(() => "var(--report-fig)"),
    ].join(" "),
    "--report-min-w": `calc(var(--report-account) + ${cols.length - 1} * var(--report-fig))`,
  } as React.CSSProperties;
}

const GRID = "grid grid-cols-[var(--report-cols)]";
// A row spans every track and hands them back to its cells, so rows align without repeating the track list.
// `items-center` because the diff cell is two lines.
// On a phone the first cell (the account) holds still while the figures scroll under it.
const ROW = cn(
  "col-span-full grid grid-cols-subgrid items-center",
  "max-md:[&>:first-child]:sticky max-md:[&>:first-child]:left-0 max-md:[&>:first-child]:z-1 max-md:[&>:first-child]:bg-background",
);

const AMOUNT_CELL = "px-2 py-2 text-right tabular-nums whitespace-nowrap last:pr-inset md:px-3";

// The report's scrollport: sideways at every width, down from lg (given the height left in the window). On paper nothing scrolls.
export function ReportScroller({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    // `data-card`: on a phone the scrollport is sized as a page's card is (globals.css, "Cards on the phone"), and the
    // cards inside it, cards in a card there, keep its width.
    // `max-sm:p-px`: the scrollport clips, and the cards' edge is the 1px ring in their shadow.
    <div
      data-card=""
      className={cn(
        // Contained sideways only below lg: there the page scrolls down, and a swipe down that started on the report
        // was held by it (overscroll-contain on both axes) and moved nothing. From lg the report is the scroller.
        "min-h-0 flex-1 overflow-x-auto overscroll-x-contain max-sm:p-px lg:overflow-y-auto lg:overscroll-contain print:overflow-visible",
        className,
      )}
    >
      <div className="min-w-[var(--report-min-w)] print:min-w-0">{children}</div>
    </div>
  );
}

// The difference against the comparison column, with relative change under it. No colour: above budget is not
// good or bad news without knowing the side of the report.
function Diff({ value, against }: { value: number; against: number | null }) {
  if (against == null) return null;
  const diff = value - against;
  const pct = against === 0 ? null : diff / Math.abs(against);
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span>{diff > 0 ? `+${formatSEK(diff)}` : formatSEK(diff)}</span>
      {pct != null && (
        <span className="text-xs text-muted">
          {diff > 0 ? "+" : ""}
          {formatPercent(pct)}
        </span>
      )}
    </span>
  );
}

// Every totalling row (section sum, cost-centre heading, bottom line) goes through one renderer so they agree on
// columns. A figure column reads off a line, account or total alike; `period` is passed in because an account
// calls it `amount` and a total `total`.
function figure(key: ColumnSpec["key"], line: ReportFigures, period: number): number | null {
  switch (key) {
    case "opening":
      return line.opening ?? 0;
    case "closing":
      return line.closing ?? 0;
    case "comparison":
      return line.comparison;
    case "accumulated":
      return line.accumulated;
    case "prior":
      return line.prior;
    case "priorAccumulated":
      return line.priorAccumulated;
    default:
      return period;
  }
}

function SummaryRow({
  cols,
  shape,
  label,
  value,
  tone,
  className,
  cellClassName,
}: {
  cols: ColumnSpec[];
  shape: Shape;
  label: React.ReactNode;
  value: ReportFigures & { total: number };
  tone?: boolean;
  className?: string;
  cellClassName?: string;
}) {
  const { isBalance } = shape;
  const result = totalValue(value, isBalance);
  // On a result report the period column *is* the result; on a balance report
  // that column is the period's movement and the result is the closing balance.
  const resultKey = isBalance ? "closing" : "amount";

  return (
    <div role="row" className={cn(ROW, className)}>
      {cols.map((c) => {
        if (c.key === "account") {
          return (
            <div key={c.key} role="cell" className="min-w-0 py-2 pl-inset pr-3">
              {label}
            </div>
          );
        }
        if (c.key === "diff" || c.key === "priorDiff") {
          return (
            <div key={c.key} role="cell" className={cn(AMOUNT_CELL, cellClassName)}>
              {c.key === "diff" ? (
                <Diff value={result} against={value.comparison} />
              ) : (
                <Diff value={value.total} against={value.prior} />
              )}
            </div>
          );
        }
        const amount = figure(c.key, value, value.total);
        return (
          <div
            key={c.key}
            role="cell"
            className={cn(
              AMOUNT_CELL,
              cellClassName,
              tone && c.key === resultKey && resultTone(result),
              tone && c.key === "comparison" && resultTone(value.comparison ?? 0),
            )}
          >
            {amount == null ? "" : formatSEK(amount)}
          </div>
        );
      })}
    </div>
  );
}

const SKELETON_NAMES = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-1/3", "w-1/2"];

/** The report while it loads: same card, column grid and real headings (from the same `Shape`), rows shimmering. */
export function ReportSkeleton({ shape }: { shape: Shape }) {
  const t = useTranslations("ledger");
  const cols = reportColumns(shape);
  return (
    <Card className="overflow-hidden" aria-busy="true">
      <div className={cn(GRID, "text-sm")}>
        <div className={cn(ROW, "border-b border-border text-xs text-muted")}>
          {cols.map((c) => (
            <div
              key={c.key}
              className={cn(
                "py-2.5 font-medium",
                c.key === "account" ? "pl-inset pr-3" : AMOUNT_CELL,
              )}
            >
              {c.key === "comparison" ? c.label : t(`col.${c.label}`)}
            </div>
          ))}
        </div>
        {[7, 5].map((count, s) => (
          <Fragment key={s}>
            {/* Not on the tinted band the real heading has: the shimmer would vanish on it. */}
            <div className="col-span-full border-t border-border px-inset py-2.5">
              <Skeleton className="h-3 w-28" />
            </div>
            {Array.from({ length: count }, (_, i) => (
              <div key={i} className={cn(ROW, "border-t border-divider")}>
                {cols.map((c) =>
                  c.key === "account" ? (
                    <div key={c.key} className="py-3 pl-inset pr-3">
                      <Skeleton
                        className={cn("h-3.5", SKELETON_NAMES[(i + s * 3) % SKELETON_NAMES.length])}
                      />
                    </div>
                  ) : (
                    <div key={c.key} className="flex justify-end px-3 py-3 last:pr-inset">
                      <Skeleton className="h-3.5 w-16" />
                    </div>
                  ),
                )}
              </div>
            ))}
          </Fragment>
        ))}
      </div>
    </Card>
  );
}

export function ReportGroupCard({
  group,
  groupMode,
  shape,
  openKey,
  rowsUrl,
  onToggle,
}: {
  group: ReportGroup;
  groupMode: GroupMode;
  shape: Shape;
  openKey: string | null;
  /** Where an opened account's voucher rows are read. */
  rowsUrl: (group: ReportGroup, account: ReportAccount) => string;
  onToggle: (key: string) => void;
}) {
  const t = useTranslations("ledger");
  const cols = reportColumns(shape);

  return (
    <Card className="overflow-hidden">
      <div role="table" className={cn(GRID, "text-sm")}>
        {groupMode === "SPECIFIED" && (
          <SummaryRow
            cols={cols}
            shape={shape}
            tone
            label={
              <span className="block truncate font-semibold">
                {group.costCenterCode
                  ? `${group.costCenterCode} - ${group.costCenterName ?? ""}`
                  : t("noCostCenter")}
              </span>
            }
            value={group}
            className="border-b border-border py-1 font-semibold"
          />
        )}

        <div role="row" className={cn(ROW, "border-b border-border text-xs text-muted")}>
          {cols.map((c) => (
            <div
              key={c.key}
              role="columnheader"
              className={cn(
                "py-2.5 font-medium",
                c.key === "account" ? "pl-inset pr-3" : AMOUNT_CELL,
              )}
            >
              {c.key === "comparison" ? c.label : t(`col.${c.label}`)}
            </div>
          ))}
        </div>

        {group.sections.map((section) => (
          <SectionRows
            key={section.key}
            section={section}
            group={group}
            groupMode={groupMode}
            shape={shape}
            cols={cols}
            openKey={openKey}
            rowsUrl={rowsUrl}
            onToggle={onToggle}
          />
        ))}
      </div>
    </Card>
  );
}

// The bottom line on the same tracks as the cards, last in the scrollport (not pinned) as a printed report puts it,
// so it moves sideways with its columns.
export function ReportResult({
  report,
  shape,
  label,
}: {
  report: LedgerReport;
  shape: Shape;
  label: string;
}) {
  const cols = reportColumns(shape);
  return (
    <Card className="overflow-hidden">
      <div role="table" className={cn(GRID, "text-sm")}>
        <SummaryRow
          cols={cols}
          shape={shape}
          tone
          label={<span className="font-semibold">{label}</span>}
          value={report}
          className="py-1"
          cellClassName="font-semibold"
        />
      </div>
    </Card>
  );
}

function SectionRows({
  section,
  group,
  groupMode,
  shape,
  cols,
  openKey,
  rowsUrl,
  onToggle,
}: {
  section: ReportSection;
  group: ReportGroup;
  groupMode: GroupMode;
  shape: Shape;
  cols: ColumnSpec[];
  openKey: string | null;
  /** Where an opened account's voucher rows are read. */
  rowsUrl: (group: ReportGroup, account: ReportAccount) => string;
  onToggle: (key: string) => void;
}) {
  const t = useTranslations("ledger");
  const { isBalance } = shape;

  return (
    <Fragment>
      <div role="row" className="col-span-full border-t border-border bg-surface">
        <div role="cell" aria-colspan={cols.length} className="px-inset py-2 text-xs font-medium">
          {t(`section.${section.key}`)}
        </div>
      </div>

      {section.accounts.map((a) => {
        const key = rowKey(group, a);
        const open = openKey === key;
        const value = rowValue(a, isBalance);
        return (
          <Fragment key={key}>
            {/* The expander is a real button, not an onClick on role="row" (no tab stop). Its hit area is stretched
                over the row via `after:`. */}
            <div
              role="row"
              className={cn(
                ROW,
                "relative cursor-pointer border-t border-divider hover:bg-hover focus-within:bg-surface",
                open && "bg-surface",
              )}
            >
              <div role="cell" className="min-w-0 py-2 pl-inset pr-3">
                <PlainButton
                  aria-expanded={open}
                  onClick={() => onToggle(key)}
                  className="text-left after:absolute after:inset-0"
                >
                  <span className="font-medium tabular-nums">{a.account}</span>{" "}
                  <span className="text-muted">{a.accountName}</span>
                </PlainButton>
              </div>
              {cols.slice(1).map((c) => {
                if (c.key === "diff" || c.key === "priorDiff") {
                  return (
                    <div key={c.key} role="cell" className={AMOUNT_CELL}>
                      {c.key === "diff" ? (
                        <Diff value={value} against={a.comparison} />
                      ) : (
                        <Diff value={a.amount} against={a.prior} />
                      )}
                    </div>
                  );
                }
                const amount = figure(c.key, a, a.amount);
                // The figure the row is read by stands out; the rest are context.
                const lead = isBalance ? c.key === "closing" : c.key === "amount";
                return (
                  <div
                    key={c.key}
                    role="cell"
                    className={cn(AMOUNT_CELL, lead ? "font-medium" : "text-muted")}
                  >
                    {amount == null ? "" : formatSEK(amount)}
                  </div>
                );
              })}
            </div>

            {open && (
              <div role="row" className="col-span-full border-t border-divider bg-surface">
                <div role="cell" aria-colspan={cols.length} className="px-inset py-3">
                  <VoucherRows url={rowsUrl(group, a)} showCostCenter={groupMode === "SUMMED"} />
                </div>
              </div>
            )}
          </Fragment>
        );
      })}

      <SummaryRow
        cols={cols}
        shape={shape}
        label={<span className="font-medium">{t(`sectionTotal.${section.key}`)}</span>}
        value={section}
        className="border-t border-border"
        cellClassName="font-medium"
      />
    </Fragment>
  );
}

// The voucher rows behind one account, fetched when it is opened: its own small table, unrelated to the report's grid.
function VoucherRows({ url, showCostCenter }: { url: string; showCostCenter: boolean }) {
  const t = useTranslations("ledger");
  const { date } = useFormat();
  const { data, error } = useQuery<RowsView>(url, { error: "ledger.rowsFailed" });
  if (error) return <p className="text-xs text-danger">{error}</p>;
  if (!data) return <p className="text-xs text-muted">{t("loadingVouchers")}</p>;
  const { rows, more } = data;
  if (rows.length === 0) return <p className="text-xs text-muted">{t("noVoucherRows")}</p>;
  return (
    <>
      <table className="w-full text-xs">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="text-muted">
              <td className="py-1 pr-3 whitespace-nowrap">{date(r.date)}</td>
              <td className="py-1 pr-3 whitespace-nowrap font-medium text-foreground">
                {r.voucher}
              </td>
              <td className="py-1 pr-3">{r.text || r.description}</td>
              {showCostCenter && (
                <td className="py-1 pr-3 whitespace-nowrap">{r.costCenter ?? "-"}</td>
              )}
              <td className="py-1 pr-3 text-right tabular-nums whitespace-nowrap">
                {r.debit ? formatSEK(r.debit) : ""}
              </td>
              <td className="py-1 text-right tabular-nums whitespace-nowrap">
                {r.credit ? formatSEK(r.credit) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {more && (
        <p className="mt-2 text-xs text-muted">{t("moreVoucherRows", { count: rows.length })}</p>
      )}
    </>
  );
}
