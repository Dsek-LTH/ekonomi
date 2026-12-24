"use client";

import { cn } from "@/lib/ui/utils";
import { useSlidingPill } from "@/lib/ui/use-sliding-pill";
import { PlainButton } from "./button";

// A pill in a pill, sliding between the options, in the pink hue every chosen view wears (collection-switch.tsx). A pill
// in the card's own colour is darker than its track in dark mode, and looked pressed in rather than chosen.
const PILL = "rounded-full bg-action-from/25";

// Icons and no words, deliberately: a view switch does not change what you are looking at. See segmented-control.tsx.
interface ViewOption<T extends string> {
  value: T;
  label: string;
  icon: (props: { className?: string }) => React.ReactNode;
}

export function ViewToggle<T extends string>({
  options,
  value,
  onChange,
  className,
  labels = false,
  "aria-label": ariaLabel,
}: {
  options: ViewOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  labels?: boolean;
  "aria-label"?: string;
}) {
  const activeIndex = options.findIndex((o) => o.value === value);
  const shape = options.map((o) => `${o.value}:${labels ? o.label : ""}`).join("|");
  const { placement, collect, pillStyle, pillClass } = useSlidingPill(activeIndex, shape);
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        // `relative`: the pill is laid over the track.
        "relative inline-flex items-center gap-0.5 rounded-full border border-transparent bg-surface p-0.5",
        className,
      )}
    >
      <span aria-hidden style={pillStyle} className={cn(pillClass, PILL)} />
      {options.map((opt, i) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <PlainButton
            key={opt.value}
            ref={collect(i)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={labels ? undefined : opt.label}
            title={labels ? undefined : opt.label}
            onClick={() => onChange(opt.value)}
            className={cn(
              // Above the pill, which would otherwise paint over the label.
              "relative flex items-center justify-center rounded-full transition-colors",
              // 26px inside the track's border and padding: 32px in all, the height of a field or button beside it.
              labels ? "h-[26px] gap-1.5 px-2.5 text-sm font-medium" : "size-[26px]",
              active
                ? cn(
                    "text-foreground",
                    // Same shape drawn statically until the pill is measured, so SSR and hydration match.
                    !placement && PILL,
                  )
                : "text-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" />
            {labels && opt.label}
          </PlainButton>
        );
      })}
    </div>
  );
}
