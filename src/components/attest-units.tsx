"use client";

import { cn } from "@/lib/ui/utils";
import { useTranslations } from "next-intl";
import { IconUsers } from "@/components/ui/icons";

/**
 * Who attests an utlägg once it is sent, under its cost split: the cost centres decide it, so it changes in front of the
 * reader as they pick. One tag per unit, since a comma-joined run of unit names read as one name.
 */
export function AttestUnits({
  units,
  className = "mt-2",
}: {
  units: string[];
  className?: string;
}) {
  const t = useTranslations("expenses.wizard");
  if (units.length === 0) return null;
  return (
    <p className={cn("flex flex-wrap items-center gap-1.5 text-xs text-muted", className)}>
      <IconUsers className="size-3.5 shrink-0" />
      {t("attestBy")}
      {units.map((unit) => (
        <span
          key={unit}
          className="rounded-control bg-surface px-2 py-0.5 font-medium text-foreground"
        >
          {unit}
        </span>
      ))}
    </p>
  );
}
