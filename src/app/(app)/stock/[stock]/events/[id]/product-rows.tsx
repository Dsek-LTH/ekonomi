"use client";

// One product on the event sheet: a can is one row, a spirit its name and total, then a row per rung of its ladder.
// What a cell holds and whether it may be typed in is the sheet's (event-client.tsx), which hands each box in as `cell`.
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Bottle } from "@/components/stock/bottle-levels";
import { useStock } from "@/components/stock/stock-context";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { IconButton } from "@/components/ui/icon-button";
import { IconAlert, IconDots, IconPlus, IconSwap, IconTrash, IconX } from "@/components/ui/icons";
import { Menu, MenuItem } from "@/components/ui/menu";
import type { StockLevelDto } from "@/lib/data/stock";
import { CELL_KINDS, WHOLE, type CellKind } from "@/lib/stock/cells";
import { usePhone } from "@/lib/ui/media";
import { formatMovementLitres, formatOreKr } from "@/lib/ui/format";
import { cn } from "@/lib/ui/utils";

/** A figure in the product's own unit: litres for a spirit, a count otherwise. */
const amount = (kind: string, n: number): string =>
  kind === "VOLUME" ? formatMovementLitres(n) : String(n);

/** What a rung is called: whole bottles, or how much is left in them. */
export function useRungName() {
  const t = useTranslations("stock");
  return (level: number): string =>
    level === WHOLE ? t("event.level.sealed") : t("event.level.rung", { level });
}

export function ProductRows({
  product,
  lines,
  left,
  sold,
  soldOre,
  fault,
  column,
  canManage,
  swapOptions,
  onSwapping,
  onSwap,
  onDrop,
  onShowLevel,
  available,
  cell,
}: {
  product: StockLevelDto;
  /** The rungs drawn, and those left out. A can has the one. */
  lines: number[];
  left: number[];
  /** What the night used of it, in its own unit, and what that cost in öre. */
  sold: number;
  soldOre: number;
  /** The first thing wrong with its cells. */
  fault: string | undefined;
  /** The one column a phone shows. */
  column: CellKind;
  canManage: boolean;
  /** The products it can be changed to, while it is being changed: then the name is a picker. */
  swapOptions: ComboOption[] | null;
  onSwapping: (on: boolean) => void;
  onSwap: (toId: string) => void;
  onDrop: () => void;
  onShowLevel: (level: number) => void;
  /** How many the night found at a rung. */
  available: (level: number) => number;
  cell: (kind: CellKind, level: number) => React.ReactNode;
}) {
  const t = useTranslations("stock");
  const { href } = useStock();
  const phone = usePhone();
  const rungName = useRungName();
  const isVolume = product.kind === "VOLUME";
  const span = phone ? 3 : CELL_KINDS.length + 2;

  // The rule between products is a step darker than those within one, so a spirit and its rungs read as one thing.
  return (
    <tbody className="divide-y divide-divider border-b border-border last:border-0">
      {/* A spirit's own row carries its name and total, typing happens on the ladder below. A can's one row is both. */}
      <tr className="divide-x divide-divider">
        <td className="group py-1 pl-inset pr-2 align-middle">
          <div className="flex items-center justify-between gap-2">
            {swapOptions ? (
              // The name while it is being changed, in place: the row is where "which product is this" is answered.
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <div className="min-w-0 flex-1">
                  <Combobox
                    autoFocus
                    value=""
                    onChange={onSwap}
                    options={swapOptions}
                    placeholder={t("event.sheet.swapTo")}
                    searchPlaceholder={t("event.sheet.addSearch")}
                    aria-label={t("event.sheet.swap")}
                    align="left"
                  />
                </div>
                <IconButton label={t("event.sheet.swapCancel")} onClick={() => onSwapping(false)}>
                  <IconX className="size-4" />
                </IconButton>
              </div>
            ) : (
              // The name and what the cellar holds, on one line from md with the count at the
              // right as on the rungs below (a long name truncates, the count does not). On a
              // phone the column is too narrow for both, so the count goes under the name.
              <span className="min-w-0 flex-1 md:flex md:flex-wrap md:items-baseline md:gap-x-2">
                <Link
                  href={href(`/${product.id}`)}
                  className="block truncate font-medium hover:underline md:min-w-0 md:flex-1"
                >
                  {product.name}
                </Link>
                {/* A can's count only. A spirit's shelf is on its rungs below, and a summary
                                          here read as a second, different count of the same bottles. */}
                {!isVolume && (
                  <span className="block truncate text-xs tabular-nums text-muted md:shrink-0">
                    {t("holding.unit", { units: product.onHand.units })}
                  </span>
                )}
                {/* A mark, not a line: a sentence under the name made the row taller. The
                                          sentence itself is the red cell's tooltip and the save bar's status. */}
                {fault && (
                  <span
                    title={t(`fault.${fault}`)}
                    className="hidden shrink-0 self-center text-danger md:inline-flex"
                  >
                    <IconAlert className="size-3.5" />
                    <span className="sr-only">{t(`fault.${fault}`)}</span>
                  </span>
                )}
              </span>
            )}
            {/* Row-level actions in a menu, icon only: forty rows with a word each would bury the products. */}
            {canManage && !swapOptions && (
              <Menu
                label={t("event.sheet.rowActions")}
                iconOnly
                variant="ghost"
                size="xs"
                icon={<IconDots className="size-4" />}
                className="shrink-0"
              >
                <MenuItem onClick={() => onSwapping(true)}>
                  <IconSwap className="size-4 shrink-0 text-muted" />
                  {t("event.sheet.swap")}
                </MenuItem>
                {/* Takes a product off the event entirely: removes its rows rather than zeroing them, since a wrong product is no movement. */}
                <MenuItem onClick={onDrop} danger>
                  <IconTrash className="size-4 shrink-0" />
                  {t("event.sheet.remove")}
                </MenuItem>
              </Menu>
            )}
          </div>
        </td>

        {CELL_KINDS.map((kind) => (
          <td
            key={kind}
            className={cn("p-0 align-middle", kind !== column && "hidden md:table-cell")}
          >
            {!isVolume && cell(kind, lines[0])}
          </td>
        ))}

        <td className="py-1 pl-2 pr-inset text-right align-middle font-medium tabular-nums">
          {/* What it cost leads, as the event list sums it (lib/stock/event.ts
                                    `soldValue`), and the quantity follows it on the same line, so the
                                    row stays the 32px of its boxes. A product with no cost yet shows
                                    only its quantity. */}
          {soldOre > 0 ? (
            <span className="whitespace-nowrap">
              {formatOreKr(soldOre)}
              <span className="ml-1.5 text-xs font-normal text-muted">
                {isVolume ? amount(product.kind, sold) : t("holding.unit", { units: sold })}
              </span>
            </span>
          ) : (
            amount(product.kind, sold)
          )}
        </td>
      </tr>

      {isVolume &&
        lines.map((level) => (
          <tr key={level} className="divide-x divide-divider">
            {/* The rung as the bottle it stands for, and how many of those the night found on the shelf. */}
            <td className="py-1 pl-8 pr-2 align-middle">
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <Bottle level={level === WHOLE ? 100 : level} />
                <span className="text-foreground">{rungName(level)}</span>
                <span className="ml-auto truncate tabular-nums">
                  {t("event.sheet.onShelf", {
                    count: available(level),
                  })}
                </span>
              </span>
            </td>
            {CELL_KINDS.map((kind) => (
              <td
                key={kind}
                className={cn("p-0 align-middle", kind !== column && "hidden md:table-cell")}
              >
                {cell(kind, level)}
              </td>
            ))}
            <td />
          </tr>
        ))}

      {/* The rungs left out, as the app's small buttons under the ladder, in line with its bottles. The whole row, or
          four of them wrap in the name's column. */}
      {left.length > 0 && (
        <tr>
          <td colSpan={span} className="py-1 pl-8 pr-2">
            <span className="flex flex-wrap items-center gap-1.5">
              {left.map((level) => (
                <Button
                  key={level}
                  variant="secondary"
                  size="xs"
                  onClick={() => onShowLevel(level)}
                  title={t("event.sheet.showLevel", { level })}
                  aria-label={t("event.sheet.showLevel", { level })}
                >
                  <IconPlus className="size-3" />
                  {rungName(level)}
                </Button>
              ))}
            </span>
          </td>
        </tr>
      )}
    </tbody>
  );
}
