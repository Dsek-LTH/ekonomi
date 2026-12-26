"use client";

// The receipt's or the invoice's rows under the fördelning (use-receipt-rows.ts): each with one button per fördelning row, in its
// colour, to give the receipt row to it. A pressed button pressed again takes the row back. "Resten till" gives every
// row not given yet to one fördelning row, for a receipt where one committee bought two things and another the rest.
//
// Several rows at a time: a press anywhere on a row picks it, with shift every row from the last one pressed. The line
// over the rows then acts on the picked ones, and so do the buttons of any row that is itself picked, since on a long
// invoice that line is out of sight.
//
// On an invoice the moms on each row has a column of its own ("25 % / 4,98 kr"), and pressing it sets another rate
// (`onRate`). Where it is tight the row's name is what is cut short.
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { PlainButton } from "@/components/ui/button";
import { CheckMark } from "@/components/ui/checkbox";
import { IconButton } from "@/components/ui/icon-button";
import { IconCheck, IconChevronDown, IconX } from "@/components/ui/icons";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/ui/utils";
import { AttestUnits } from "@/components/attest-units";
import { oreToSEK } from "@/lib/domain/money";
import { VAT_RATES } from "@/lib/domain/row-vat";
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
  onRate,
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
  /** Sets the moms rate of rows, or leaves it to the reading with null. An invoice's only. */
  onRate?: (keys: readonly string[], rate: number | null) => void;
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
  const [pickedKeys, setPickedKeys] = useState<ReadonlySet<string>>(new Set());
  // The row pressed last, where a press with shift starts from.
  const anchor = useRef<string | null>(null);
  // Only rows still listed: another document put first has other rows.
  const picked = rows.filter((r) => pickedKeys.has(r.key));
  const keysOf = (list: ListedReceiptRow[]) => list.map((r) => r.key);
  const clear = () => setPickedKeys(new Set());

  function press(key: string, range: boolean) {
    const at = rows.findIndex((r) => r.key === key);
    const from = range ? rows.findIndex((r) => r.key === anchor.current) : -1;
    const span = from < 0 ? [rows[at]!] : rows.slice(Math.min(from, at), Math.max(from, at) + 1);
    const on = !pickedKeys.has(key);
    const next = new Set(pickedKeys);
    for (const r of span) {
      if (on) next.add(r.key);
      else next.delete(r.key);
    }
    anchor.current = key;
    setPickedKeys(next);
  }

  /** What a row's own button acts on: every picked row when it is one of them, else itself. */
  const reach = (r: ListedReceiptRow) => (pickedKeys.has(r.key) ? keysOf(picked) : [r.key]);
  function give(keys: string[], to: string | null) {
    onAssign(keys, to);
    // Done with the picked rows, but a button on a row beside them leaves them picked.
    if (keys.some((k) => pickedKeys.has(k))) clear();
  }

  // Which fördelning row a button stands for: its cost centre, else its place.
  const nameOf = (a: AllocationRow, i: number) => a.costCenterCode || t("rowNumber", { n: i + 1 });

  const vatOf = (r: ListedReceiptRow) => formatSEK(oreToSEK(r.net == null ? 0 : r.amount - r.net));
  /** The tooltip: the rate, whether it is certain, and the row without it. */
  const vatHint = (r: ListedReceiptRow) =>
    r.net == null
      ? t("rowsVatNone")
      : [
          t("rowsRate", { rate: r.rate ?? 0 }),
          r.guess && t("rowsGuess"),
          t("rowsNet", { net: formatSEK(oreToSEK(r.net)) }),
        ]
          .filter(Boolean)
          .join(", ");
  // The rows' moms does not follow for certain from the invoice's: said once, and the rows it concerns are grey.
  const doubt = rows.find((r) => r.guess)?.guess;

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
        <div className="flex items-center gap-2.5">
          <PlainButton
            role="checkbox"
            aria-checked={
              picked.length === 0 ? false : picked.length === rows.length ? true : "mixed"
            }
            aria-label={t("rowsPickAll")}
            title={t("rowsPickAll")}
            onClick={() =>
              picked.length === rows.length ? clear() : setPickedKeys(new Set(keysOf(rows)))
            }
            className="rounded-mark"
          >
            <CheckMark
              on={picked.length === rows.length}
              mixed={picked.length > 0 && picked.length < rows.length}
            />
          </PlainButton>
          <h3 className="text-sm font-semibold">
            {t("rowsTitle", { kind })}
            {rows.some((r) => r.net != null) && (
              <span className="ml-1.5 font-normal text-muted">{t("rowsWithVat")}</span>
            )}
          </h3>
        </div>
        {/* Over the rows' own buttons, so it is found before a long receipt has been scrolled through. */}
        {(picked.length > 0 || open.length > 0) && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
            <span className="mr-1" role="status">
              {picked.length > 0 ? t("rowsPicked", { count: picked.length }) : t("rowsRest")}
            </span>
            {allocations.map((a, ai) => (
              <PlainButton
                key={a.id}
                onClick={() => give(keysOf(picked.length > 0 ? picked : open), a.id)}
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
            {picked.length > 0 && (
              <>
                {onRate && (
                  <RateMenu
                    label={t("rowsSetVat")}
                    onRate={(rate) => onRate(keysOf(picked), rate)}
                    resettable={picked.some((r) => r.rateSet)}
                    className="flex h-6 items-center gap-1 rounded-full border border-border px-2 text-xs text-foreground hover:bg-surface"
                  >
                    {t("rowsVat")}
                  </RateMenu>
                )}
                <IconButton label={t("rowsPickNone")} size="sm" onClick={clear}>
                  <IconX className="size-3.5" />
                </IconButton>
              </>
            )}
          </div>
        )}
      </div>

      {doubt && <p className="mb-2 text-xs text-muted">{t("rowsDoubt", { why: doubt })}</p>}

      <ul className="border-t border-border" onPointerLeave={() => onHover(null)}>
        {rows.map((r, i) => {
          const on = pickedKeys.has(r.key);
          const heading = docs > 1 && (i === 0 || rows[i - 1]!.doc !== r.doc);
          return (
            <li key={r.key} className="border-b border-divider last:border-b-0">
              {heading && (
                <div className="border-b border-divider pt-3 pb-1 pl-6.5 text-xs font-medium text-muted">
                  {docLabel(r.doc)}
                </div>
              )}
              {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
              <div
                onPointerEnter={() => onHover(r.key)}
                // The box at its start is the way in for a keyboard: its press comes up to here.
                onClick={(e) => {
                  // Not a press on its moms or its cost centres, nor in the moms menu, which is drawn outside the row.
                  const to = e.target as Element;
                  if (!e.currentTarget.contains(to) || to.closest("[data-row-tools]")) return;
                  press(r.key, e.shiftKey);
                }}
                // Shift would mark the text between the two presses.
                onMouseDown={(e) => e.shiftKey && e.preventDefault()}
                className={cn(
                  // Out to the card's edges, so the hover tint does not stop at the last button.
                  "relative -mx-inset grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-2 pr-inset pl-10.5 text-sm",
                  onRate
                    ? "sm:grid-cols-[minmax(6rem,1fr)_8.5rem_5.5rem_minmax(0,auto)]"
                    : "sm:grid-cols-[minmax(6rem,1fr)_5.5rem_minmax(0,auto)]",
                  on ? "bg-action-from/15" : hovered === r.key && "bg-surface",
                )}
              >
                <PlainButton
                  role="checkbox"
                  aria-checked={on}
                  aria-label={t("rowPick", { row: r.text })}
                  className="absolute top-4.5 left-inset -translate-y-1/2 rounded-mark sm:top-1/2"
                >
                  <CheckMark on={on} />
                </PlainButton>
                <span className="min-w-0 truncate" title={r.text}>
                  {r.text}
                </span>
                <span className="text-right tabular-nums sm:order-2">
                  {formatSEK(oreToSEK(r.amount))}
                </span>
                {/* On a phone the moms and the buttons share a line. From sm each is a column, the moms before the amount. */}
                <div className="col-span-2 flex items-start justify-between gap-3 sm:contents">
                  {onRate && (
                    <div
                      className="flex shrink-0 text-muted tabular-nums sm:order-1 sm:justify-end"
                      data-row-tools=""
                    >
                      <RateMenu
                        label={vatHint(r)}
                        current={r.rate}
                        onRate={(rate) => onRate(reach(r), rate)}
                        resettable={r.rateSet}
                        className={cn(
                          "-ml-1.5 flex items-center gap-0.5 rounded-full px-1.5 text-xs whitespace-nowrap transition-colors hover:bg-hover hover:text-foreground sm:-mr-1.5 sm:ml-0",
                          r.rate != null && !r.guess && "text-foreground",
                        )}
                      >
                        {r.rate ?? 0} % / {vatOf(r)}
                      </RateMenu>
                    </div>
                  )}
                  <span
                    className="ml-auto flex flex-wrap justify-end gap-1 sm:order-3 sm:ml-0"
                    data-row-tools=""
                  >
                    {allocations.map((a, ai) => {
                      const given = r.to === a.id;
                      const color = allocationColor(ai);
                      return (
                        <PlainButton
                          key={a.id}
                          aria-pressed={given}
                          aria-label={t("rowGive", { row: r.text, to: nameOf(a, ai) })}
                          onClick={() => give(reach(r), given ? null : a.id)}
                          className={cn(
                            "flex h-6 min-w-10 items-center justify-center gap-1 rounded-full border px-2 text-xs tabular-nums transition-colors",
                            given
                              ? "font-medium text-foreground"
                              : "border-border text-muted hover:text-foreground",
                          )}
                          style={
                            given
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

/** The moms rates to pick from, behind a small word. */
function RateMenu({
  label,
  current,
  onRate,
  resettable,
  className,
  children,
}: {
  label: string;
  current?: number | null;
  onRate: (rate: number | null) => void;
  /** A rate was set by hand, so there is a reading to go back to. */
  resettable: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("allocation");
  return (
    <Menu
      label={label}
      align="end"
      narrow
      triggerClassName={className}
      trigger={
        <>
          {children}
          <IconChevronDown className="size-3" />
        </>
      }
    >
      {VAT_RATES.map((rate) => (
        <MenuItem key={rate} onClick={() => onRate(rate)}>
          <span className="flex-1 tabular-nums">{t("rowsRatePick", { rate })}</span>
          {rate === current && <IconCheck className="size-4 text-muted" />}
        </MenuItem>
      ))}
      {resettable && (
        <>
          <MenuSeparator />
          <MenuItem onClick={() => onRate(null)}>{t("rowsRateReset")}</MenuItem>
        </>
      )}
    </Menu>
  );
}
