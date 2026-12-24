"use client";

// Which cost centres an utlägg or a levfaktura is charged to, and how much to each: a plain list in the form's card, a
// rule between its rows and no frame. The same list with one cost centre as with several, whose amount is then the
// form's own and not asked.
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { AmountInput } from "@/components/ui/amount-input";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { CONTROL_CELL, Input } from "@/components/ui/field";
import { IconCheck, IconPlus, IconX } from "@/components/ui/icons";
import { parseSEK, sekToInput } from "@/lib/domain/money";
import type { CostCenter } from "@/lib/domain/types";
import { formatSEK } from "@/lib/ui/format";
import { cn, uid } from "@/lib/ui/utils";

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
  /** Each row's colour, when the receipt's rows are given to it (components/receipt/use-receipt-rows.ts): the same as on
   *  its buttons in the list of receipt rows and on the receipt. */
  colorOf?: (index: number) => string;
}

// From the container's xl (36rem) up the rows are columns. Below it a row is its picker, with the rest under it.
const COLS = "@xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_9rem_2.25rem]";

export function AllocationEditor({ costCenters, grossAmount, value, onChange, colorOf }: Props) {
  const t = useTranslations("allocation");
  // Only ever the row `add` just made.
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
  const total = value.reduce((s, r) => s + parseSEK(r.amount), 0);
  const left = grossAmount - total;
  const balanced = Math.abs(left) < 0.005;
  const single = value.length <= 1;
  // The sum can be right with a row still empty, which is not done.
  const complete = value.every((r) => r.costCenterCode && parseSEK(r.amount) !== 0);

  // One row is the whole utlägg: its amount is kept equal to the gross.
  const only = single ? value[0] : undefined;
  useEffect(() => {
    if (!only) return;
    if (Math.abs(parseSEK(only.amount) - grossAmount) < 0.005) return;
    onChange([{ ...only, amount: grossAmount ? sekToInput(grossAmount) : "" }]);
  }, [only, grossAmount, onChange]);

  const update = (id: string, patch: Partial<AllocationRow>) =>
    onChange(value.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  function add() {
    const row = makeRow("");
    setFocusRowId(row.id);
    onChange([...value, row]);
  }

  const options = costCenters.map((c) => ({
    value: c.code,
    label: `${c.code} - ${c.name}`,
    short: c.code,
  }));

  const picker = (row: AllocationRow) => (
    <Combobox
      size="sm"
      autoFocus={row.id === focusRowId}
      options={options}
      value={row.costCenterCode}
      onChange={(v) => update(row.id, { costCenterCode: v })}
      placeholder={t("pick")}
      searchPlaceholder={t("search")}
      aria-label={t("costCenter")}
      variant="cell"
    />
  );
  const comment = (row: AllocationRow) => (
    <Input
      size="sm"
      placeholder={t("commentPlaceholder")}
      aria-label={t("comment")}
      value={row.comment}
      onChange={(e) => update(row.id, { comment: e.target.value })}
      className={CONTROL_CELL}
    />
  );
  const addButton = (
    <Button
      variant="ghost"
      size="xs"
      type="button"
      onClick={add}
      disabled={value.length >= costCenters.length}
      className="-ml-2.5 @xl:-ml-1.5"
    >
      <IconPlus className="size-3.5" />
      {t("add")}
    </Button>
  );

  return (
    <div className="@container">
      <div
        className={cn(
          "hidden h-8 items-center border-b border-border text-xs font-medium text-muted @xl:grid",
          COLS,
        )}
      >
        <span className="pl-6.5">{t("costCenter")}</span>
        <span className="px-2.5">{t("comment")}</span>
        <span className="pr-2.5 text-right">{t("amountPlaceholder")}</span>
      </div>

      {/* `focus-fills`: the active field is filled, not ringed (globals.css). */}
      <div className="focus-fills divide-y divide-divider">
        {value.map((row, index) => (
          <div
            key={row.id}
            data-unpicked={row.costCenterCode ? undefined : true}
            className={cn(
              "grid grid-cols-[minmax(0,1fr)_2.25rem] items-center gap-2 py-3 @xl:gap-0 @xl:py-0",
              COLS,
            )}
          >
            {/* The dot is as far from the edge as from the field, and stands over the + below and the text over its label. As columns the room is there without a dot too,
                so a row does not move when it gets one. */}
            <div
              className={cn("relative order-1 min-w-0 @xl:order-none @xl:pl-5", colorOf && "pl-5")}
            >
              {colorOf && (
                // The colour it shares with its receipt rows.
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 left-1.5 size-2 -translate-y-1/2 rounded-full"
                  style={{ background: colorOf(index) }}
                />
              )}
              {picker(row)}
            </div>
            <div className="order-3 col-span-2 grid grid-cols-[minmax(0,1fr)_9rem] gap-2 @xl:contents">
              {comment(row)}
              <AmountInput
                size="sm"
                width="full"
                value={row.amount}
                onChange={(amount) => update(row.id, { amount })}
                placeholder={t("amountPlaceholder")}
                aria-label={t("amountPlaceholder")}
                suffix={t("unit")}
                // Alone it takes the whole amount, which is asked for above.
                disabled={single}
                className={CONTROL_CELL}
                inputClassName="text-right"
              />
            </div>
            <span className="order-2 flex justify-center @xl:order-none">
              {!single && (
                <Button
                  iconOnly={t("removeRow")}
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => onChange(value.filter((r) => r.id !== row.id))}
                >
                  <IconX className="size-4" />
                </Button>
              )}
            </span>
          </div>
        ))}
      </div>

      {/* What is wrong, in words, or that nothing is. Ends where the amounts do. */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 @xl:pr-11.5">
        {addButton}
        {grossAmount !== 0 && (!balanced || complete) && (
          <span
            role="status"
            className={cn(
              "flex items-center gap-1.5 text-sm font-medium tabular-nums",
              balanced ? "text-success" : "text-danger",
            )}
          >
            {balanced && <IconCheck className="size-4" />}
            {balanced
              ? t("allGiven")
              : t(left > 0 ? "leftToGive" : "tooMuch", { amount: formatSEK(Math.abs(left)) })}
          </span>
        )}
      </div>
    </div>
  );
}
