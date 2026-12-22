"use client";

import Link from "next/link";

import { cn } from "@/lib/ui/utils";
import { useChosen, useSlidingPill } from "@/lib/ui/use-sliding-pill";
import { PlainButton } from "./button";

export interface CollectionOption {
  value: string;
  label: string;
  count?: number;
  /** Drawn before the label. Optional: most switches are words alone. */
  icon?: (props: { className?: string }) => React.ReactNode;
}

export type Collections = {
  label: string;
  value: string;
  options: CollectionOption[];
} & (
  | { href: (value: string) => string; onChange?: never }
  | { onChange: (value: string) => void; href?: never }
);

// `relative`: the pill is laid over the track. On a phone the options share the leftover width (flex-auto) so "Min resultatenhet" stays on one line.
const TRACK =
  "relative inline-flex rounded-full border border-border-control bg-surface p-0.5 max-md:flex max-md:w-full";

// A pill in a pill: both fully round, so the curves run parallel at any height. Round is the shape of choosing what you
// see (as ViewToggle), so a switch between views is never taken for a button (globals.css, the radius note).
// The pink hue, not the primary button: which collection is shown is a view, not the next step.
const PILL = "rounded-full bg-action-from/25";

const Count = ({ count }: { count?: number }) =>
  count ? <span className="ml-1.5 tabular-nums opacity-70">{count}</span> : null;

export function CollectionSwitch({ label, value, options, href, onChange }: Collections) {
  // A Link's page takes a moment to arrive: the pill moves on the click, not when it lands (useChosen).
  const [chosen, choose] = useChosen(value);
  const activeIndex = options.findIndex((o) => o.value === chosen);
  // Watches labels and counts, not `options` (a fresh array every render).
  const shape = options.map((o) => `${o.value}:${o.label}:${o.count ?? ""}`).join("|");
  const { placement, collect, pillStyle, pillClass } = useSlidingPill(activeIndex, shape);

  const item = (active: boolean) =>
    cn(
      // Above the pill, which would otherwise paint over the label.
      "relative flex h-[26px] items-center rounded-full px-3.5 text-sm font-medium transition-colors max-md:flex-auto max-md:justify-center max-md:whitespace-nowrap",
      active
        ? cn(
            "text-foreground",
            // Same shape drawn statically until the pill is measured, so SSR and hydration match.
            !placement && PILL,
          )
        : "text-muted hover:text-foreground",
    );

  const pill = <span aria-hidden style={pillStyle} className={cn(pillClass, PILL)} />;

  // Real hrefs, so links can be opened in a new tab and prefetched.
  if (href) {
    return (
      <nav aria-label={label} className={TRACK}>
        {pill}
        {options.map((o, i) => (
          <Link
            key={o.value}
            ref={collect(i)}
            href={href(o.value)}
            aria-current={o.value === value ? "page" : undefined}
            onClick={(e) => {
              // A click that opens a new tab leaves this page where it is.
              if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey)
                choose(o.value);
            }}
            data-tour={`scope:${o.value}`}
            className={item(o.value === chosen)}
          >
            {o.icon && <o.icon className="mr-1.5 size-4 shrink-0" />}
            {o.label}
            <Count count={o.count} />
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <div role="tablist" aria-label={label} className={TRACK}>
      {pill}
      {options.map((o, i) => (
        <PlainButton
          key={o.value}
          ref={collect(i)}
          type="button"
          role="tab"
          aria-selected={o.value === chosen}
          onClick={() => {
            choose(o.value);
            onChange(o.value);
          }}
          data-tour={`scope:${o.value}`}
          className={item(o.value === chosen)}
        >
          {o.icon && <o.icon className="mr-1.5 size-4 shrink-0" />}
          {o.label}
          <Count count={o.count} />
        </PlainButton>
      ))}
    </div>
  );
}
