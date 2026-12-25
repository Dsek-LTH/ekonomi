"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconChevronDown } from "@/components/ui/icons";
import { cn } from "@/lib/ui/utils";
import { useEscape } from "@/lib/ui/escape";
import { useDismissOnOutside } from "@/lib/ui/dismiss";
import { placeAnchored, useAnchorRect } from "@/lib/ui/anchored-panel";
import { Button, PlainButton } from "./button";

const CloseCtx = createContext<() => void>(() => {});

export function Menu({
  label,
  icon,
  variant = "primary",
  size = "md",
  disabled,
  loading = false,
  align = "end",
  compact = false,
  iconOnly = false,
  phoneIcon = false,
  accessibleName,
  trigger,
  triggerClassName,
  narrow = false,
  holdOpen = false,
  className,
  children,
}: {
  label: string;
  icon?: React.ReactNode;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
  disabled?: boolean;
  /** For a list's own +, with `phoneIcon`: below sm a large bare mark, with no outline (globals.css). */
  compact?: boolean;
  /** The icon alone in a circle (label is the tooltip and the accessible name): new, more, download. */
  iconOnly?: boolean;
  /** The icon alone on a phone, with the label from sm (Button's `phoneIcon`). */
  phoneIcon?: boolean;
  /** Accessible name where the drawn label leans on context ("Räkenskapsår 2026"). */
  accessibleName?: string;
  /** An action picked here is still running: the trigger carries the spinner. */
  loading?: boolean;
  /** Draw this instead of a button, for a trigger that is not an action. `label` stays the accessible name. */
  trigger?: React.ReactNode;
  triggerClassName?: string;
  /** A panel as wide as its items rather than at least 14rem. */
  narrow?: boolean;
  align?: "start" | "end";
  /** Open whatever the reader does, e.g. for a guide; a press outside or Escape closes only what the reader opened. */
  holdOpen?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);

  // Held in state: the panel is positioned from outside its subtree (lib/ui/anchored-panel.ts).
  const shown = open || holdOpen;
  const [rect, setRect] = useAnchorRect(shown, triggerRef, panelRef, close);

  // Measured in a frame, not the effect, which would render twice.
  useEffect(() => {
    if (!holdOpen) return;
    const frame = requestAnimationFrame(() =>
      setRect(triggerRef.current?.getBoundingClientRect() ?? null),
    );
    return () => cancelAnimationFrame(frame);
  }, [holdOpen, setRect]);

  function toggle() {
    setOpen((o) => {
      if (!o && triggerRef.current) setRect(triggerRef.current.getBoundingClientRect());
      return !o;
    });
  }

  // Both boxes count as inside: the panel is portalled. Escape returns focus to the button.
  useDismissOnOutside(open, [boxRef, panelRef], close);

  const WANTED = 220;

  // No `cap`: WANTED is the flip threshold, not a ceiling.
  // Lined up with the trigger's end the panel grows to the left. Where the trigger is so near the left edge that the
  // panel's least width (min-w-56, and the window's 8px) does not fit, it grows to the right instead of off the screen.
  const side = align === "end" && rect && !narrow && rect.right < 232 ? "start" : align;
  const panelStyle = () => placeAnchored(rect, { wanted: WANTED, align: side });

  useEscape(open, () => {
    setOpen(false);
    triggerRef.current?.focus();
  });

  return (
    <div ref={boxRef} className={cn("relative", className)}>
      {trigger ? (
        <PlainButton
          ref={triggerRef}
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={shown}
          aria-label={label}
          title={label}
          onClick={toggle}
          className={triggerClassName}
        >
          {trigger}
        </PlainButton>
      ) : (
        <Button
          ref={triggerRef}
          variant={variant}
          size={size}
          disabled={disabled}
          loading={loading}
          aria-haspopup="menu"
          aria-expanded={shown}
          iconOnly={iconOnly ? label : undefined}
          phoneIcon={phoneIcon ? label : undefined}
          {...(accessibleName && { "aria-label": accessibleName })}
          compact={compact}
          onClick={toggle}
          // The wrapper decides the width, so a stretched wrapper stretches the trigger.
          className={iconOnly || phoneIcon ? undefined : "w-full"}
        >
          {icon}
          {!iconOnly && !phoneIcon && <span>{label}</span>}
          {!iconOnly && !phoneIcon && (
            <IconChevronDown
              className={cn(
                "size-4 transition-transform duration-200 ease-out-quint",
                shown && "rotate-180",
              )}
            />
          )}
        </Button>
      )}

      {/* Portalled with fixed positioning so overflow ancestors (TableScroll) cannot clip it.
      z-210 is the combobox's layer: above modals at z-200, below notifications at z-220.
      Never on paper: a "PDF" item prints while its panel is still closing. */}
      {shown &&
        rect &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            aria-label={label}
            // Its own focus layer (lib/ui/focus-trap.ts).
            data-popup-layer=""

            style={panelStyle()}
            className={cn(
              "z-210 max-h-[min(70vh,26rem)] w-max print:hidden max-w-[min(22rem,80vw)] overflow-y-auto rounded-panel border border-border bg-background p-1 nest-panel-[5px] shadow-[var(--shadow-pop)]",
              narrow ? "min-w-28" : "min-w-56",
            )}
          >
            <CloseCtx.Provider value={close}>{children}</CloseCtx.Provider>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function MenuItem({
  onClick,
  disabled,
  danger,
  className,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  /** Deletes something: red, also under the pointer. */
  danger?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const close = useContext(CloseCtx);
  return (
    <PlainButton
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        close();
        onClick();
      }}
      className={cn(
        "flex w-full items-center gap-2 rounded-nested px-2.5 py-2 text-left text-sm transition-colors disabled:pointer-events-none disabled:opacity-40",
        danger ? "text-danger hover:bg-danger-soft" : "hover:bg-hover",
        className,
      )}
    >
      {children}
    </PlainButton>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-border/60" />;
}

export function MenuLabel({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted">{children}</p>;
}

export function MenuNote({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 pb-1.5 pt-1 text-xs leading-snug text-muted">{children}</p>;
}

/**
 * A menu at the pointer, for a right-click. The same panel and items as `Menu`; it closes on a
 * pick, a press outside, Escape, or a scroll (it is pinned to a point, not to an element).
 */
export function ContextMenu({
  x,
  y,
  label,
  onClose,
  children,
}: {
  x: number;
  y: number;
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDismissOnOutside(true, panelRef, onClose);
  useEscape(true, onClose);

  const latest = useRef(onClose);
  useEffect(() => {
    latest.current = onClose;
  });
  useEffect(() => {
    // The first item takes focus, so the arrow-free menu still works from the keyboard (Tab).
    panelRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const close = () => latest.current();
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, []);

  const WIDTH = 224;
  const style = {
    ...placeAnchored(new DOMRect(x, y, 0, 0), { wanted: 160 }),
    left: Math.min(Math.max(8, x), window.innerWidth - WIDTH - 8),
  };

  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      aria-label={label}
      data-popup-layer=""
      style={style}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      // Fades in (@starting-style). It goes at once on a pick, so what was picked shows without a wait.
      className="z-210 w-56 overflow-y-auto rounded-panel border border-border bg-background p-1 nest-panel-[5px] shadow-[var(--shadow-pop)] transition-[opacity,scale] duration-150 ease-out-quint starting:scale-[0.98] starting:opacity-0 motion-reduce:transition-none"
    >
      <CloseCtx.Provider value={onClose}>{children}</CloseCtx.Provider>
    </div>,
    document.body,
  );
}
