"use client";

import { useRef } from "react";
import { useScrollStrip } from "@/lib/ui/scroll-strip";
import { useChosen, useSlidingPill } from "@/lib/ui/use-sliding-pill";
import { cn } from "@/lib/ui/utils";
import { PlainButton } from "./button";

// Which slice of the collection: a row of pills, the chosen one in the pink hue. Counts belong here, not on the
// collection switch.
const PILL = "rounded-full bg-action-from/25";

/**
 * A count inside a pill, rounded concentrically with it: an inner corner is the outer one less the gap between them.
 * The pill is 32px tall (radius 16) and the count 18px, so the gap is (32 - 18) / 2 = 7px and the count's radius
 * 16 - 7 = 9px, half its height: a pill itself, and a circle for one digit (as wide as it is tall at least).
 */
export const PILL_COUNT =
  "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-xs leading-none tabular-nums";

interface FilterTab<T extends string> {
  value: T;
  label: string;
  badge?: number;
  /** Work waiting on the reader: pink like the nav count (shell/nav-count.tsx), not a grey tally. */
  waiting?: boolean;
}

export function FilterTabs<T extends string>({
  options,
  value,
  onChange,
  fill = false,
  className,
  "aria-label": ariaLabel,
}: {
  options: FilterTab<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Divide the width equally. Off by default (a filter bar's tabs read as one phrase); on for a switcher that is the whole row. */
  fill?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [chosen, choose] = useChosen(value);
  const index = options.findIndex((o) => o.value === chosen);
  useScrollStrip(bar, index, row);
  // The chosen slice wears the pill that slides between options, as the Mina/Alla switch (collection-switch.tsx) does:
  // both choose what is shown, so they look alike (the radius note in globals.css).
  const shape = options.map((o) => `${o.value}:${o.label}:${o.badge ?? ""}`).join("|");
  const { placement, collect, pillStyle, pillClass } = useSlidingPill(index, shape);

  return (
    // Scrolls rather than wraps (a second row reads as a second question). On a phone the side with more fades out
    // and the active tab is kept in view (useScrollStrip).
    <div
      ref={bar}
      role="tablist"
      aria-label={ariaLabel}
      className={cn("scroll-strip relative overflow-x-auto py-2", className)}
    >
      {/* The pill is measured in this row, which scrolls with it, so it stays on its tab however far the strip is
          scrolled. */}
      <div ref={row} className={cn("relative flex gap-1", fill ? "w-full" : "w-max")}>
        {options.map((opt, i) => {
          const active = opt.value === chosen;
          return (
            <PlainButton
              key={opt.value}
              ref={collect(i)}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                choose(opt.value);
                onChange(opt.value);
              }}
              data-tour={`tab:${opt.value}`}
              className={cn(
                // Above the pill, which would otherwise paint over the label.
                "relative z-1 inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full pl-3 text-sm font-medium transition-colors",
                // With a count, the count's edge is as far from the pill's end as from its top and bottom (7px, see
                // PILL_COUNT), so the two curves run parallel. Without one, the label's padding either side.
                opt.badge != null && opt.badge > 0 ? "pr-1.75" : "pr-3",
                // Filling, a tab is a share of the row; otherwise exactly as wide as its text.
                fill ? "flex-1 justify-center" : "shrink-0",
                active
                  ? cn("text-foreground", !placement && PILL)
                  : // No fill on hover: the pill arriving over it read as two shapes merging. The label darkens, as on
                    // the switches.
                    "text-muted hover:text-foreground",
              )}
            >
              {opt.label}
              {opt.badge != null && opt.badge > 0 && (
                <span
                  className={cn(
                    PILL_COUNT,
                    opt.waiting
                      ? // Work waiting on the reader, pink as the nav count. On the chosen pill, which is that pink, a
                        // lighter box so the count still stands out.
                        active
                        ? "bg-background/70 font-semibold text-foreground"
                        : "bg-action-from/30 font-medium text-foreground"
                      : active
                        ? "bg-background/70 text-foreground"
                        : "bg-surface text-muted",
                  )}
                >
                  {opt.badge}
                </span>
              )}
            </PlainButton>
          );
        })}
        {/* Last, so it is not one of the tabs `children[index]` counts (useScrollStrip). Under the labels (z-1). */}
        <span aria-hidden style={pillStyle} className={cn(pillClass, PILL)} />
      </div>
    </div>
  );
}
