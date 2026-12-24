"use client";

import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconHelp } from "@/components/ui/icons";
import { placeAnchored, useAnchorRect } from "@/lib/ui/anchored-panel";
import { useDismissOnOutside } from "@/lib/ui/dismiss";
import { useEscape } from "@/lib/ui/escape";
import { cn } from "@/lib/ui/utils";
import { PlainButton } from "./button";

// A "?" with an explanation too long for a title attribute. Hover, focus and click all open it.
// Portalled to <body> with position: fixed (lib/ui/anchored-panel.ts): absolute got painted over by sticky rows and cut by scroll boxes.
export function InfoHint({
  label,
  children,
  className,
  triggerClassName,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
  /** The "?" itself, in place of its own look: set into a button (InfoButton below), it takes that button's ink. */
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const [rect, setRect] = useAnchorRect(open, button, panel, () => setOpen(false));

  const show = () => {
    setRect(button.current?.getBoundingClientRect() ?? null);
    setOpen(true);
  };

  // Escape goes through the shared stack (lib/ui/escape.ts) so a hint inside a dialog does not close both. A press elsewhere also closes.
  useEscape(open, () => setOpen(false));
  useDismissOnOutside(open, [wrap, panel], () => setOpen(false));

  return (
    <span
      ref={wrap}
      className={cn("relative inline-flex", className)}
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
    >
      <PlainButton
        ref={button}
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={() => (open ? setOpen(false) : show())}
        className={
          triggerClassName ??
          "flex size-7 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
        }
      >
        <IconHelp className="size-4" />
      </PlainButton>
      {open &&
        rect &&
        createPortal(
          <span
            ref={panel}
            id={id}
            role="tooltip"
            style={placeAnchored(rect, {
              wanted: 160,
              width: Math.min(288, window.innerWidth - 16),
              minHeight: 80,
            })}
            // Over dialogs: shares <body> with the modals at z-[200].
            className="z-[210] overflow-y-auto rounded-panel border border-border bg-background p-3 text-left text-xs leading-relaxed font-normal text-muted shadow-[var(--shadow-pop)]"
          >
            {children}
          </span>,
          document.body,
        )}
    </span>
  );
}

/**
 * A button with its explanation at its end: the "?" sits inside the button's right edge, so the two read as one
 * control. Laid over the button, not in it (a button may not hold another): pressing the label is the button,
 * hovering or pressing the "?" opens the hint. The "?" is rounded concentrically with the button (rounded-nested),
 * 4px in from its edge. Dropped below sm, where the button is its icon alone (`phoneIcon`) and has no room for it.
 */
export function InfoButton({
  hint,
  hintLabel,
  children,
  pill = false,
  className,
}: {
  /** The button is a pill (Button `pill`): the "?" is round too, which at an even 4px gap is concentric. */
  pill?: boolean;
  /** What the "?" opens. */
  hint: React.ReactNode;
  /** The "?"'s accessible name. */
  hintLabel: string;
  /** The button, with room at its end for the "?" (`sm:pr-9`). */
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-flex nest-control-1", className)}>
      {children}
      {/* Its own box: InfoHint's `relative` would beat an `absolute` passed to it. */}
      <span className="absolute inset-y-0 right-1 flex items-center max-sm:hidden">
        <InfoHint
          label={hintLabel}
          triggerClassName={cn(
            "flex size-6 items-center justify-center text-current opacity-70 transition hover:bg-black/10 hover:opacity-100 focus-visible:opacity-100",
            pill ? "rounded-full" : "rounded-nested",
          )}
        >
          {hint}
        </InfoHint>
      </span>
    </span>
  );
}
