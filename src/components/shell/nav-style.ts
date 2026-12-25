import { cn } from "@/lib/ui/utils";

// The look the app's sidebar and the settings' share, so the two stay the same size. Only the ground differs.

export const SIDEBAR_CARD =
  "rounded-panel nest-panel-2 bg-[color-mix(in_srgb,var(--color-action-from)_40%,var(--color-background))]";

/** The settings' sidebar: a grey one step deeper than the page's, in light and dark alike. */
export const SETTINGS_SIDEBAR_CARD =
  "rounded-panel nest-panel-2 bg-[color-mix(in_srgb,var(--color-foreground)_8%,var(--color-canvas))]";

export const navRowClass = (active: boolean) =>
  cn(
    "flex h-8 shrink-0 items-center gap-2.5 rounded-nested px-2 text-sm transition-colors",
    active
      ? // Lighter than the sidebar's ground, not deeper: white, or in the dark a light veil.
        "bg-white font-medium text-foreground dark:bg-white/15"
      : "text-foreground hover:bg-white/50 dark:hover:bg-white/8",
  );

export const navIconClass = (active: boolean) =>
  cn("size-[18px] shrink-0", active && "text-action-from");
