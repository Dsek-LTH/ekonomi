"use client";

// The sheet's three totals (intäkter, kostnader, resultat): a strip on the phone, and from md the first row of the
// card pinned over the sheet, with the formula bar and the column header.
import { useState, type ReactNode } from "react";
import { PlainButton } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { compareDiff, diffClass, fmt, fmtSigned } from "./budget-helpers";
import { useSheet } from "./sheet-context";
import { SheetHeader } from "./sheet-section";

/** Drawn twice (the strip and the card) from one place so they cannot disagree. */
function useSummary(changeImpact: number) {
  const { t, tRam, totals, compareTotals } = useSheet();
  return [
    {
      label: t("totalIncome"),
      ref: "#intäkter",
      v: totals.income,
      a: compareTotals.income,
      incomeLike: true,
      signed: false,
      impact: undefined as number | undefined,
    },
    {
      label: t("totalCosts"),
      ref: "#kostnader",
      v: totals.cost,
      a: compareTotals.cost,
      incomeLike: false,
      signed: false,
      impact: undefined as number | undefined,
    },
    {
      label: tRam("result"),
      ref: "#resultat",
      v: totals.result,
      a: compareTotals.result,
      signed: true,
      incomeLike: true,
      impact: changeImpact,
    },
  ];
}

export function SummaryStrip({
  changeImpact,
  compareOnPhone,
  onCompareOnPhone,
}: {
  /** How much of the result is editorial changes. */
  changeImpact: number;
  compareOnPhone: boolean;
  onCompareOnPhone: (show: boolean) => void;
}) {
  const { t, tRam, tGroup, compare, totals } = useSheet();
  const summary = useSummary(changeImpact);
  const [summaryOpen, setSummaryOpen] = useState(false);
  return (
    // Sticky layer is square and opaque; the rounded card inside it would show rows through its corner arcs.
    <div className="sticky top-app-bar z-10 bg-canvas md:hidden">
      {/* `data-card`: the full width of main's column on a phone, like the grid under it (globals.css, "Cards on the phone"). */}
      <div data-card="" className="rounded-panel border border-border bg-background">
        <PlainButton
          onClick={() => setSummaryOpen((o) => !o)}
          aria-expanded={summaryOpen}
          className="grid w-full grid-cols-3 gap-2 px-3 py-2 text-left"
        >
          {summary.map((s) => (
            <span key={s.label} className="min-w-0">
              <span className="block truncate text-xs text-muted">{s.label}</span>
              <span
                className={cn(
                  "block truncate text-sm font-semibold tabular-nums",
                  s.signed && (s.v < 0 ? "text-danger" : s.v > 0 ? "text-success" : ""),
                )}
              >
                {s.signed ? fmtSigned(s.v) : fmt(s.v)}
              </span>
            </span>
          ))}
        </PlainButton>

        {summaryOpen && (
          <div className="space-y-2 border-t border-border px-3 py-2 text-xs">
            {compare &&
              summary.map((s) => (
                <div key={s.label} className="space-y-1">
                  <p className="flex items-baseline justify-between gap-2 text-muted">
                    <span className="truncate">
                      {s.label} - {compare.label}
                    </span>
                    <span className="shrink-0 tabular-nums text-foreground">{fmt(s.a)}</span>
                  </p>
                  <p className="flex items-baseline justify-between gap-2 text-muted">
                    <span className="truncate">
                      {s.label} - {tGroup("diff")}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 tabular-nums",
                        diffClass(compareDiff(s.v, s.a, compare.vsActuals), s.incomeLike),
                      )}
                    >
                      {fmtSigned(compareDiff(s.v, s.a, compare.vsActuals))}
                    </span>
                  </p>
                </div>
              ))}
            {changeImpact !== 0 && (
              <p className="flex items-baseline justify-between gap-2 text-muted">
                <span className="truncate">{tRam("changes")}</span>
                <span className="shrink-0 tabular-nums">
                  <span className={diffClass(changeImpact, true)}>{fmtSigned(changeImpact)}</span>
                  <span className="ml-2 text-muted">
                    {t("originallyLabel")}{" "}
                    <span className="tabular-nums text-foreground">
                      {fmtSigned(totals.result - changeImpact)}
                    </span>
                  </span>
                </span>
              </p>
            )}

            {compare && (
              <PlainButton
                onClick={() => onCompareOnPhone(!compareOnPhone)}
                className="text-xs font-medium link"
              >
                {compareOnPhone ? t("hideCompareColumns") : t("showCompareColumns")}
              </PlainButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The totals, the formula bar and the column header as one card, pinned so they stay
 * in view while the rows scroll: under what the shell pins over the page
 * (--sticky-top, app-shell.tsx) while the page scrolls, at the top of the sheet pane from lg,
 * where the pane scrolls on its own (budget-client.tsx). The grid hangs straight from
 * it (SheetGrid), so no gap below (mb-0 over space-y-4). Above it an opaque strip keeps
 * rows from showing between band and card, needless from lg, where nothing is above
 * the pane's top and the card then lines up with the sidebar. z-15: above a selected
 * cell (z-index 10, `.budget-grid` in globals.css), below the band (z-20). Cells moved
 * to are kept out from under it (`revealCell` in use-cell-edit.ts).
 */
export function SheetHead({
  changeImpact,
  formulaBar,
  rangeStatus,
}: {
  changeImpact: number;
  formulaBar: ReactNode;
  /** The selected block's sum and count, beside the formula bar. */
  rangeStatus: ReactNode;
}) {
  const { t, tRam, tGroup, compare } = useSheet();
  const summary = useSummary(changeImpact);
  return (
    <div
      data-sheet-head
      className="sticky z-15 -mt-2 mb-0 hidden bg-canvas pt-2 md:top-(--sticky-top) md:block lg:top-0 lg:mt-0 lg:pt-0"
    >
      {/* The three totals as the sheet card's first row, one line each: what it is and its reference on the
          left, the figure on the right. Tiles of their own over the card took twice the height, and with the
          title over them the sheet started half a screen down. */}
      <div className="grid-lines budget-grid overflow-clip rounded-t-panel border border-b-0 border-border bg-background">
        <div className="grid grid-cols-3 divide-x divide-border border-b border-border">
          {summary.map((s) => (
            <div key={s.label} className="min-w-0 px-4 py-2">
              <p className="flex items-baseline justify-between gap-3">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate text-xs text-muted">
                    {compare ? tGroup("ofBudget", { label: s.label }) : s.label}
                  </span>
                  {/* What a formula writes to read this figure, as the gutter shows a row's #. */}
                  <span className="shrink-0 font-mono text-[11px] text-faint">{s.ref}</span>
                </span>
                <span
                  className={cn(
                    "shrink-0 text-base font-semibold tabular-nums",
                    s.signed && (s.v < 0 ? "text-danger" : s.v > 0 ? "text-success" : ""),
                  )}
                >
                  {s.signed ? fmtSigned(s.v) : fmt(s.v)}
                </span>
              </p>
              {/* Name each figure, or they run together. */}
              {compare && (
                <>
                  <p className="mt-1 flex items-baseline justify-between gap-3 text-xs">
                    <span className="truncate text-muted">{compare.label}</span>
                    <span className="shrink-0 tabular-nums">{fmt(s.a)}</span>
                  </p>
                  <p
                    className="mt-1 flex items-baseline justify-between gap-3 text-xs"
                    title={tGroup(compare.vsActuals ? "diffHintActuals" : "diffHintBudget")}
                  >
                    <span className="truncate text-muted">{tGroup("diff")}</span>
                    <span
                      className={cn(
                        "shrink-0 tabular-nums",
                        diffClass(compareDiff(s.v, s.a, compare.vsActuals), s.incomeLike),
                      )}
                    >
                      {fmtSigned(compareDiff(s.v, s.a, compare.vsActuals))}
                    </span>
                  </p>
                </>
              )}

              {s.impact !== undefined && s.impact !== 0 && (
                <p className="mt-1 flex items-baseline justify-between gap-3 text-xs text-muted">
                  <span className="truncate">{tRam("changes")}</span>
                  <span className="shrink-0 tabular-nums">
                    <span className={diffClass(s.impact, true)}>{fmtSigned(s.impact)}</span>
                    <span className="ml-2">
                      {t("originallyLabel")}{" "}
                      <span className="text-foreground">{fmtSigned(s.v - s.impact)}</span>
                    </span>
                  </span>
                </p>
              )}
            </div>
          ))}
        </div>
        {(formulaBar || rangeStatus) && (
          <div className="flex items-center border-b border-border">
            <div className="min-w-0 flex-1">{formulaBar}</div>
            {rangeStatus && <span className="border-l border-border">{rangeStatus}</span>}
          </div>
        )}
        <SheetHeader />
      </div>
    </div>
  );
}
