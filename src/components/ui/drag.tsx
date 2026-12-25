"use client";

// The grip is hidden from keyboards and screen readers: a drag is never the only way to do something.
import { cn } from "@/lib/ui/utils";

/** The grip you pick a row up by (a handle, so clicks into cells are not drags). The parent row must carry `group`.
 * `onPointerDown` starts a pointer drag, where the row follows the cursor. */
export function DragHandle({
  onPointerDown,
  title,
  className,
}: {
  onPointerDown: (e: React.PointerEvent) => void;
  title: string;
  className?: string;
}) {
  return (
    <span
      onPointerDown={onPointerDown}
      title={title}
      aria-hidden
      className={cn(
        // touch-none: a touch on the grip is a drag, not a scroll.
        "cursor-grab touch-none select-none opacity-0 transition-opacity active:cursor-grabbing group-hover:opacity-100",
        className,
      )}
    >
      ⠿
    </span>
  );
}
