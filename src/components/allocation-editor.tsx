"use client";

// Which cost centres an utlägg is charged to, and how much to each. Same look as the voucher table
// (components/voucher-editor.tsx); each row is a card on a phone. With one row its amount is the utlägg's own
// and not asked.
import { Button, PlainButton } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { cn, uid } from "@/lib/ui/utils";
import { parseSEK, sekToInput } from "@/lib/domain/money";
import { AmountInput } from "@/components/ui/amount-input";
import { CONTROL_CELL, CONTROL_SIZES } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { IconPlus, IconX } from "@/components/ui/icons";
import { formatSEK } from "@/lib/ui/format";
import type { CostCenter } from "@/lib/domain/types";

export interface AllocationRow {
  id: string;
  costCenterCode: string;
  amount: string;
  comment: string;
}

export function makeRow(code: string, amount = "", comment = ""): AllocationRow {
  return { id: uid(), costCenterCode: code, amount, comment };
}

interface Props {
  costCenters: CostCenter[];
  /** SEK, a magnitude. What the rows have to add up to. */
  grossAmount: number;
  value: AllocationRow[];
  onChange: (rows: AllocationRow[]) => void;
  /** Each row's colour, when the receipt's rows are given to them (components/receipt/use-receipt-rows.ts): the same as
   *  on its buttons in the list of receipt rows and on the receipt. */
  colorOf?: (index: number) => string;
}

// The table's columns, from the container's xl (36rem) up, so the split keeps its table beside the document panel.
const COLS = "@xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_9rem_2.25rem]";

export function AllocationEditor({ costCenters, grossAmount, value, onChange, colorOf }: Props) {
  const t = useTranslations("allocation");
  // Only ever the row `add` just made.
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
  const total = value.reduce((s, r) => s + parseSEK(r.amount), 0);
  // Zero means nothing to distribute yet.
  const balanced = grossAmount !== 0 && Math.abs(total - grossAmount) < 0.005;
  const left = grossAmount - total;
  const single = value.length <= 1;

  // One row is the whole utlägg: its amount is kept equal to the gross.
  const only = single ? value[0] : undefined;
  useEffect(() => {
    if (!only) return;
    if (Math.abs(parseSEK(only.amount) - grossAmount) < 0.005) return;
    onChange([{ ...only, amount: grossAmount ? sekToInput(grossAmount) : "" }]);
  }, [only, grossAmount, onChange]);

  function update(id: string, patch: Partial<AllocationRow>) {
    onChange(value.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function remove(id: string) {
    if (value.length <= 1) return;
    onChange(value.filter((r) => r.id !== id));
  }

  // A new row starts unpicked, so focus goes to the cost centre.
  function add() {
    const row = makeRow("");
    setFocusRowId(row.id);
    onChange([...value, row]);
  }

  const ccOptions = costCenters.map((c) => ({
    value: c.code,
    label: `${c.code} - ${c.name}`,
    short: c.code,
  }));

  const comment = cn(
    "min-w-0 w-full border border-border-control bg-background italic text-muted",
    CONTROL_SIZES.sm,
    // The placeholder names the field on a phone's cards. In the table the column head does, so it is not said on every row.
    "text-sm placeholder:text-muted focus:not-italic focus:text-foreground @xl:placeholder:text-transparent",
    CONTROL_CELL,
  );

  return (
    <div className="@container">
      <div className="space-y-2 @xl:space-y-0 @xl:overflow-hidden @xl:rounded-control @xl:border @xl:border-border">
        <div
          className={cn(
            "hidden divide-x divide-border border-b border-border bg-surface text-xs font-medium text-muted @xl:grid",
            COLS,
          )}
        >
          <span className="px-2.5 py-2">{t("costCenter")}</span>
          <span className="px-2.5 py-2">{t("comment")}</span>
          {/* Over the remove column too, so the head has no empty cell. Padded by that column to sit over the amounts. */}
          <span className="col-span-2 py-2 pl-2.5 pr-[calc(2.25rem+0.625rem)] text-right">
            {t("amountPlaceholder")}
          </span>
        </div>

        {value.map((row, index) => (
          <div
            key={row.id}
            // Found by a form's "Saknas: kostnadsställe" (expenses/new), which puts the caret in the first row still to pick.
            data-unpicked={row.costCenterCode ? undefined : true}
            // Washed in its colour when receipt rows are given to it, so its buttons in the list are found.
            style={
              colorOf && !single
                ? { background: `color-mix(in srgb, ${colorOf(index)} 9%, transparent)` }
                : undefined
            }
            className={cn(
              "group relative grid gap-2 rounded-control border border-border bg-surface/50 p-2",
              "@xl:gap-0 @xl:divide-x @xl:divide-border @xl:rounded-none @xl:border-0 @xl:border-b @xl:bg-transparent @xl:p-0 @xl:last:border-b-0",
              COLS,
            )}
          >
            <Combobox
              size="sm"
              autoFocus={row.id === focusRowId}
              options={ccOptions}
              value={row.costCenterCode}
              onChange={(v) => update(row.id, { costCenterCode: v })}
              placeholder={t("pick")}
              searchPlaceholder={t("search")}
              aria-label={t("costCenter")}
              variant="cell"
            />
            <div className="grid grid-cols-[minmax(0,1fr)_9rem] gap-2 @xl:contents">
              <input
                type="text"
                placeholder={t("commentPlaceholder")}
                value={row.comment}
                onChange={(e) => update(row.id, { comment: e.target.value })}
                className={comment}
              />
              {single ? (
                <span
                  aria-label={t("amountPlaceholder")}
                  className={cn(
                    "flex items-center justify-end rounded-control border border-border bg-surface px-2.5 text-sm tabular-nums text-muted",
                    CONTROL_SIZES.sm,
                    CONTROL_CELL,
                  )}
                >
                  {grossAmount ? formatSEK(grossAmount) : ""}
                </span>
              ) : (
                <AmountInput
                  size="sm"
                  width="full"
                  value={row.amount}
                  onChange={(amount) => update(row.id, { amount })}
                  placeholder={t("amountPlaceholder")}
                  aria-label={t("amountPlaceholder")}
                  suffix={t("unit")}
                  className={CONTROL_CELL}
                  inputClassName="text-right @xl:placeholder:text-transparent"
                />
              )}
            </div>
            <span className="contents @xl:flex @xl:items-center @xl:justify-center">
              {!single && (
                <PlainButton
                  onClick={() => remove(row.id)}
                  aria-label={t("removeRow")}
                  title={t("removeRow")}
                  className={cn(
                    "absolute -right-2 -top-2 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted shadow-sm",
                    "@xl:static @xl:size-7 @xl:rounded-control @xl:border-0 @xl:bg-transparent @xl:shadow-none",
                    "opacity-0 transition-opacity hover:text-danger focus:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
                  )}
                >
                  <IconX className="size-3 @xl:size-4" />
                </PlainButton>
              )}
            </span>
          </div>
        ))}

        {/* Differens under the amounts, as the voucher table's foot (components/voucher-editor.tsx): green at nothing, red
            otherwise. No sum beside it, since when the rows meet the utlägg that is the amount already asked above. */}
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 pt-1",
            "@xl:grid @xl:items-center @xl:gap-0 @xl:border-t @xl:border-border @xl:pt-0",
            COLS,
          )}
        >
          <div className="@xl:px-1.5 @xl:py-1.5">
            <Button
              variant="ghost"
              size="xs"
              type="button"
              onClick={add}
              disabled={single ? costCenters.length < 2 : value.length >= costCenters.length}
            >
              <IconPlus className="size-3.5" />
              {single ? t("split") : t("add")}
            </Button>
          </div>
          {!single && (
            <span className="flex items-baseline gap-3 text-sm font-medium tabular-nums @xl:contents">
              <span className="@xl:px-2.5 @xl:py-2 @xl:text-right">{t("difference")}</span>
              <span
                className={cn(
                  "whitespace-nowrap @xl:px-2.5 @xl:py-2 @xl:text-right",
                  // Nothing to meet yet is not wrong, so not red.
                  grossAmount === 0 ? "text-muted" : balanced ? "text-success" : "text-danger",
                )}
              >
                {formatSEK(balanced ? 0 : Math.abs(left))}
              </span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
