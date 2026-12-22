"use client";

import { useId } from "react";

import { cn } from "@/lib/ui/utils";
import { IconSearch } from "./icons";

export function SearchInput({
  className,
  inputClassName,
  action,
  id,
  ...props
}: {
  className?: string;
  inputClassName?: string;
  /** A FieldAction at the field's end, inside its border (the scanner beside a product search). */
  action?: React.ReactNode;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "className">) {
  // Every field gets an id: a browser will not autofill one with neither id nor name.
  const autoId = useId();
  return (
    // A pill: a search chooses what a list shows, the role that is round (the radius note in globals.css). Anything
    // set inside it (the action) is a pill too, which with an even gap is concentric on its own.
    <div className={cn("relative [&_button]:rounded-full", className)}>
      <IconSearch className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
      <input
        id={id ?? autoId}
        type="search"
        // The field's own sizes (CONTROL_SIZES.sm) but its corner: two radius classes would be settled by stylesheet
        // order, not by which came last. Wider ends than a field's, as a pill's curve takes room.
        className={cn(
          "field-ring h-9 w-full rounded-full border border-border-control bg-background pl-9 pr-3.5 text-sm text-foreground placeholder:text-muted sm:h-8",
          // A long hint ends in an ellipsis on a phone rather than being cut through a word.
          "max-md:text-ellipsis",
          // Room for the action: its 32px (24px from sm) and the gap to the border.
          action ? "pr-11 sm:pr-10" : undefined,
          inputClassName,
        )}
        {...props}
      />
      {action && (
        // As far in from the pill's end as from its top and bottom (FieldAction pulls 6px out): 2px on a phone (32 in
        // 36), 4px from sm (24 in 32).
        <div className="absolute inset-y-0 right-2 flex items-center sm:right-[10px]">{action}</div>
      )}
    </div>
  );
}
