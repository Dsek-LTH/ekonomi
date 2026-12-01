"use client";

// A product's shelf drawn as bottles: one per rung that holds a bottle (a full one for sealed), filled to its level,
// with how many stand there beneath it. A UNIT product is its count, nothing to draw.
import { useId } from "react";
import { useTranslations } from "next-intl";
import { LEVELS, bottlesAt, type OpenBottles } from "@/lib/stock/levels";
import { cn } from "@/lib/ui/utils";

type Size = "sm" | "md" | "lg";
/** The count's type at each size: a list row, a figure among figures (the product page), a headline. */
const COUNT: Record<Size, string> = {
  sm: "text-sm",
  md: "text-xl font-semibold",
  lg: "text-2xl font-semibold leading-none",
};
const BOTTLE: Record<Size, string> = { sm: "size-[18px]", md: "size-6", lg: "size-8" };

export function BottleLevels({
  kind,
  sealed,
  open,
  size = "sm",
}: {
  kind: "UNIT" | "VOLUME";
  sealed: number;
  open: OpenBottles;
  size?: Size;
}) {
  const t = useTranslations("stock");

  if (kind === "UNIT") {
    return (
      <span
        className={cn(
          "tabular-nums",
          // A row's count takes the row's own type.
          size !== "sm" && COUNT[size],
          sealed === 0 && "text-muted",
        )}
      >
        {t("holding.unit", { units: sealed })}
      </span>
    );
  }

  // A bottle per rung that holds one, sealed first and always there (faded at nought), with how many beneath.
  const rungs = [
    { level: 100, count: sealed },
    ...LEVELS.filter((l) => bottlesAt(open, l) > 0).map((l) => ({
      level: l,
      count: bottlesAt(open, l),
    })),
  ];
  const opened = rungs.slice(1).reduce((sum, r) => sum + r.count, 0);
  const label = t("holding.volume", { sealed, open: opened });

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn("inline-flex items-end", size === "sm" ? "gap-2" : "gap-4")}
    >
      {rungs.map(({ level, count }) => (
        <span
          key={level}
          className={cn(
            "inline-flex flex-col items-center",
            size === "sm" ? "gap-0.5" : "gap-1",
            count === 0 && "opacity-40",
          )}
        >
          <Bottle level={level} size={size} />
          <span
            className={cn("leading-none tabular-nums", size === "sm" ? "text-xs" : COUNT[size])}
          >
            {count}
          </span>
        </span>
      ))}
    </span>
  );
}

/** One bottle filled to `level` per cent, in the app's icon style (24-unit box, 1.6 stroke, muted ink). Also marks a spirit's ladder rungs on the event sheet. */
const BODY =
  "M10.5 5.9l-2.6 2.6A2 2 0 0 0 7.3 9.9V20a1.5 1.5 0 0 0 1.5 1.5h6.4a1.5 1.5 0 0 0 1.5-1.5V9.9a2 2 0 0 0-.6-1.4l-2.6-2.6z";

export function Bottle({ level, size = "sm" }: { level: number; size?: Size }) {
  // The body's inside runs from y 5.9 to 20.7 and the level is measured over that, shoulder included.
  // The liquid continues under the stroke to 21.5, and the neck is never filled.
  const top = 5.9;
  const inner = 20.7;
  const bottom = 21.5;
  const fill = level > 0 ? ((inner - top) * level) / 100 + (bottom - inner) : 0;
  const clip = useId();
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("shrink-0 text-muted", BOTTLE[size])}
      aria-hidden
    >
      {fill > 0 && (
        <>
          <clipPath id={clip}>
            <path d={BODY} />
          </clipPath>
          <rect
            x="7"
            y={bottom - fill}
            width="10"
            height={fill}
            clipPath={`url(#${clip})`}
            className="fill-current opacity-70"
            stroke="none"
          />
        </>
      )}
      <path d="M10 2.5h4M10.5 2.5v3.4l-2.6 2.6A2 2 0 0 0 7.3 9.9V20a1.5 1.5 0 0 0 1.5 1.5h6.4a1.5 1.5 0 0 0 1.5-1.5V9.9a2 2 0 0 0-.6-1.4l-2.6-2.6V2.5" />
    </svg>
  );
}
