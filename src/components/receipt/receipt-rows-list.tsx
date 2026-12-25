"use client";

// The receipt's or the invoice's rows under the fördelning (use-receipt-rows.ts): each with one button per fördelning row, in its
// colour, to give the receipt row to it. A pressed button pressed again takes the row back. "Resten till" gives every
// row not given yet to one fördelning row, for a receipt where one committee bought two things and another the rest.
import { useTranslations } from "next-intl";
import { PlainButton } from "@/components/ui/button";
import { IconCheck } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/ui/utils";
import { AttestUnits } from "@/components/attest-units";
import { oreToSEK } from "@/lib/domain/money";
import { formatSEK } from "@/lib/ui/format";
import type { AllocationRow } from "@/components/allocation-editor";
import { allocationColor, type ListedReceiptRow } from "./use-receipt-rows";

export function ReceiptRowsList({
  rows,
  allocations,
  docLabel,
  reading,
  failed,
  hovered,
  onHover,
  onAssign,
  statusAbove = false,
  kind = "receipt",
  attestUnits = [],
}: {
  rows: ListedReceiptRow[];
  allocations: AllocationRow[];
  /** The heading over a document's rows, when there are several documents. */
  docLabel: (doc: number) => string;
  reading: boolean;
  failed: boolean;
  hovered: string | null;
  onHover: (key: string | null) => void;
  onAssign: (keys: readonly string[], to: string | null) => void;
  /** The page follows this reading in its ReadingStatus, so nothing is said here while it runs. */
  statusAbove?: boolean;
  /** Whose rows: a receipt's (an utlägg) or an invoice's (a levfaktura). */
  kind?: "receipt" | "invoice";
  /** Who attests, on the same line as what is left. Without rows it stands on its own. */
  attestUnits?: string[];
}) {
  const t = useTranslations("allocation");
  const docs = new Set(rows.map((r) => r.doc)).size;
  const open = rows.filter((r) => r.to == null);
  const openSum = open.reduce((s, r) => s + r.amount, 0);
  // Which fördelning row a button stands for: its cost centre, else its place.
  const nameOf = (a: AllocationRow, i: number) => a.costCenterCode || t("rowNumber", { n: i + 1 });

  if (rows.length === 0) {
    if (reading && statusAbove) return <AttestUnits units={attestUnits} />;
    if (!reading && !failed)
      return (
        <>
          <p className="mt-3 text-sm text-muted">{t("rowsNone", { kind })}</p>
          <AttestUnits units={attestUnits} />
        </>
      );
    return (
      <>
        <p className="mt-3 flex items-center gap-2 text-sm text-muted">
          {reading && <Spinner size="sm" />}
          {reading ? t("rowsReading", { kind }) : t("rowsFailed", { kind })}
        </p>
        <AttestUnits units={attestUnits} />
      </>
    );
  }

  return (
    // A part of its own under the fördelning: a rule across the whole card, then a list that looks like the one above.
    <div className="-mx-inset mt-4 border-t border-divider px-inset pt-4">
      <div className="mb-2 flex min-h-6 flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <h3 className="text-sm font-semibold">
          {t("rowsTitle", { kind })}
          {rows.some((r) => r.net != null) && (
            <span className="ml-1.5 font-normal text-muted">{t("rowsWithVat")}</span>
          )}
        </h3>
        {/* Over the rows' own buttons, so it is found before a long receipt has been scrolled through. */}
        {open.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
            <span className="mr-1">{t("rowsRest")}</span>
            {allocations.map((a, ai) => (
              <PlainButton
                key={a.id}
                type="button"
                onClick={() =>
                  onAssign(
                    open.map((r) => r.key),
                    a.id,
                  )
                }
                className="flex h-6 min-w-10 items-center justify-center gap-1 rounded-full border border-border px-2 text-xs text-foreground hover:bg-surface"
              >
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ background: allocationColor(ai) }}
                />
                {nameOf(a, ai)}
              </PlainButton>
            ))}
          </div>
        )}
      </div>

      <ul className="border-t border-border" onPointerLeave={() => onHover(null)}>
        {rows.map((r, i) => {
          const at = r.to == null ? -1 : allocations.findIndex((a) => a.id === r.to);
          const heading = docs > 1 && (i === 0 || rows[i - 1]!.doc !== r.doc);
          return (
            <li key={r.key} className="border-b border-divider last:border-b-0">
              {heading && (
                <div className="border-b border-divider pt-3 pb-1 pl-6.5 text-xs font-medium text-muted">
                  {docLabel(r.doc)}
                </div>
              )}
              <div
                onPointerEnter={() => onHover(r.key)}
                className={cn(
                  // Out to the card's edges, so the hover tint does not stop at the last button.
                  "relative -mx-inset grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-2 pr-inset pl-10.5 text-sm",
                  "sm:grid-cols-[minmax(0,1fr)_5.5rem_auto]",
                  hovered === r.key && "bg-surface",
                )}
              >
                {/* The fördelning's own dot, in its column: filled in the colour of the row this went to, a ring until then. */}
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-4.5 left-5.5 size-2 -translate-y-1/2 rounded-full sm:top-1/2",
                    at < 0 && "border border-border-control",
                  )}
                  style={at >= 0 ? { background: allocationColor(at) } : undefined}
                />
                <span className="min-w-0 truncate" title={r.text}>
                  {r.text}
                </span>
                <span className="text-right tabular-nums">
                  {formatSEK(oreToSEK(r.amount))}
                  {/* With the moms the invoice prints it without: what it was, and at what rate. */}
                  {r.net != null && (
                    <span
                      className="block text-xs text-muted"
                      title={t("rowsNet", { net: formatSEK(oreToSEK(r.net)) })}
                    >
                      {r.rate != null ? t("rowsRate", { rate: r.rate }) : t("rowsVatShare")}
                    </span>
                  )}
                </span>
                <span className="col-span-2 flex flex-wrap justify-end gap-1 sm:col-span-1">
                  {allocations.map((a, ai) => {
                    const on = r.to === a.id;
                    const color = allocationColor(ai);
                    return (
                      <PlainButton
                        key={a.id}
                        type="button"
                        aria-pressed={on}
                        aria-label={t("rowGive", { row: r.text, to: nameOf(a, ai) })}
                        onClick={() => onAssign([r.key], on ? null : a.id)}
                        className={cn(
                          "flex h-6 min-w-10 items-center justify-center gap-1 rounded-full border px-2 text-xs tabular-nums transition-colors",
                          on
                            ? "font-medium text-foreground"
                            : "border-border text-muted hover:text-foreground",
                        )}
                        style={
                          on
                            ? {
                                borderColor: color,
                                background: `color-mix(in srgb, ${color} 22%, transparent)`,
                              }
                            : undefined
                        }
                      >
                        <span
                          aria-hidden
                          className="size-2 rounded-full"
                          style={{ background: color }}
                        />
                        {nameOf(a, ai)}
                      </PlainButton>
                    );
                  })}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      {/* What is left, under the rows as the fördelning says it under its own. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-2">
        <AttestUnits units={attestUnits} className="" />
        <p
          role="status"
          className={cn(
            "ml-auto flex items-center gap-1.5 text-sm tabular-nums",
            open.length === 0 ? "font-medium text-success" : "text-muted",
          )}
        >
          {open.length === 0 && <IconCheck className="size-4" />}
          {open.length === 0
            ? t("rowsAllGiven")
            : t("rowsOpen", { count: open.length, amount: formatSEK(oreToSEK(Math.abs(openSum))) })}
        </p>
      </div>
    </div>
  );
}
