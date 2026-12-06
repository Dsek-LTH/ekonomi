import { cn } from "@/lib/ui/utils";
import { SOFT_FILL } from "./button";

/**
 * A choice card: a bordered button with a title and a line under it, chosen in the pink fill. How a purchase was
 * paid is chosen this way in the utlägg wizard and on the delivery sheet. Locked cards are shown muted.
 */
export const optionCard = (selected: boolean, locked = false) =>
  cn(
    "w-full rounded-control border px-4 py-3 text-left transition-colors",
    selected
      ? cn("border-action-from/50", SOFT_FILL)
      : locked
        ? "border-border opacity-50"
        : "border-border hover:bg-hover",
  );
