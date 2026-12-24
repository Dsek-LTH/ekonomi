"use client";

// The pieces of a table that picks products by count: Flytta and the board's Logga. A scanner for the end of the
// search, and a stepper that counts single units.
import { useTranslations } from "next-intl";
import { IconButton } from "@/components/ui/icon-button";
import { IconMinus, IconPlus, IconScan } from "@/components/ui/icons";
import { FieldAction } from "@/components/ui/field";
import { cn } from "@/lib/ui/utils";

/** The scanner, for the end of a product search (a table's `searchAction`). */
export function ScanAction({ onScan }: { onScan: () => void }) {
  const t = useTranslations("stock.stepper");
  return (
    <FieldAction label={t("scan")} onClick={onScan}>
      <IconScan />
    </FieldAction>
  );
}

/** Fewer, the figure, more: held between nothing and `max`. 44px for a thumb, 32px (`compact`) in a table's row. */
export function Stepper({
  name,
  units,
  max,
  onChange,
  compact = false,
}: {
  /** The product, for the buttons' names. */
  name: string;
  units: number;
  max: number;
  onChange: (units: number) => void;
  compact?: boolean;
}) {
  const t = useTranslations("stock.stepper");
  const empty = max <= 0;
  const button = cn("control-fill", compact ? "size-8" : "size-11");
  const icon = compact ? "size-4" : "size-5";
  return (
    <div className="inline-flex shrink-0 items-center gap-1.5 align-middle">
      <IconButton
        label={t("less", { name })}
        disabled={units <= 0}
        onClick={() => onChange(units - 1)}
        className={button}
      >
        <IconMinus className={icon} />
      </IconButton>
      <input
        inputMode="numeric"
        value={units === 0 ? "" : String(units)}
        placeholder="0"
        onChange={(e) => onChange(Number(e.target.value.replace(/[^0-9]/g, "")) || 0)}
        disabled={empty}
        aria-label={t("units", { name })}
        className={cn(
          "field-ring rounded-control field-fill text-center font-semibold tabular-nums disabled:opacity-50",
          compact ? "h-8 w-12 text-sm" : "h-11 w-14 text-base",
        )}
      />
      <IconButton
        label={t("more", { name })}
        disabled={empty || units >= max}
        onClick={() => onChange(units + 1)}
        className={button}
      >
        <IconPlus className={icon} />
      </IconButton>
    </div>
  );
}
