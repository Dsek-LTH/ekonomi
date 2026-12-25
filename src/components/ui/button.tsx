import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { Spinner } from "./spinner";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "dangerOutline" | "link";
/** The one size, and xs for inside a table row. */
type Size = "xs" | "md";

/**
 * The pink hue: the third of the three looks a button may have (the grey pill with a pink icon, the plain grey, this). The sidebar's current
 * page wears it too. Also for anything chosen that is drawn by hand (a segment, a choice card), so a selected thing
 * is never black.
 */
export const SOFT_FILL = "bg-action-from/15 text-foreground";
export const SOFT_HOVER = "hover:bg-action-from/25";
/** A text-only button's hover: a faint pink hue, so not even a hover turns a button grey. */
export const TEXT_HOVER = "hover:bg-action-from/10";

// A primary button is a grey pill with a pink icon (.action-pill in globals.css), as a list's Nytt utlägg
// first was: every primary button carries an icon for it. Secondary is the same without the pink. Ghost
// is text, with the faint hue on hover. Danger is red, which is a warning and not a fourth colour.
const VARIANTS: Record<Variant, string> = {
  primary: "action-pill border active:scale-[0.98]",
  // A soft grey tint and no edge, as a field and the primary have.
  secondary: "control-fill text-foreground active:scale-[0.98]",
  ghost: `text-foreground ${TEXT_HOVER}`,
  danger: "bg-danger text-on-danger hover:bg-danger-hover active:scale-[0.98]",
  dangerOutline: "control-fill text-danger hover:bg-danger-soft",
  link: "font-medium link disabled:opacity-40",
};

// One height for every control that can sit beside another: 36px on a phone, 32px from sm up, the same as a field
// (CONTROL_BOX in ui/field.tsx), a menu button and the collection switch. The ends are 14px, as a pill's curve takes
// room. A button never comes out shorter than the input next to it. xs is the exception: an action inside a table row,
// where nothing sits beside it and the row's height is the point. Still 32px on a phone, for the thumb.
const SIZES: Record<Size, string> = {
  xs: "h-8 gap-1.5 px-2.5 text-xs sm:h-6",
  md: "h-9 px-3.5 text-sm sm:h-8",
};

/**
 * A <button> with no look of its own, and the one every button in the app is built on (Button, IconButton, the
 * table's pagers, a picker's trigger). Two things every button needs: `type="button"` unless it submits a form, and
 * autoComplete="off", since Firefox restores a disabled state on reload and Back before hydration, which left stale
 * enabled buttons and a hydration warning. Off lets the server's answer stand.
 */
export function PlainButton({
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { ref?: React.Ref<HTMLButtonElement> }) {
  return <button type={type} {...{ autoComplete: "off" }} {...props} />;
}

// Dimming is applied per render: a busy button is disabled but must not fade. cn() only concatenates, so never both.
const BASE =
  "inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 ease-out-quint disabled:pointer-events-none whitespace-nowrap";
// Not for the primary, which has its own disabled look in .action-pill (globals.css).
const DIMMED = "disabled:opacity-40";

// The icon alone: a circle as tall as the button would be with its word.
const ROUND: Record<Size, string> = {
  xs: "size-8 sm:size-6",
  md: "size-9 sm:size-8",
};

// The circle on a phone, the pill with its word from sm.
const ROUND_ON_PHONE: Record<Size, string> = {
  xs: "size-8 gap-1.5 text-xs sm:h-6 sm:w-auto sm:px-2.5",
  md: "size-9 text-sm sm:h-8 sm:w-auto sm:px-3.5",
};

// Every button is round: a pill round a word, a circle round an icon alone.
const shape = (size: Size, iconOnly?: string, phoneIcon?: string) =>
  cn(
    "rounded-full",
    iconOnly
      ? cn(ROUND[size], "shrink-0")
      : phoneIcon
        ? cn(ROUND_ON_PHONE[size], "shrink-0")
        : SIZES[size],
  );

const withWord = (icon: React.ReactNode, word?: string) =>
  word ? (
    <>
      {icon}
      <span className="max-sm:hidden">{word}</span>
    </>
  ) : (
    icon
  );

type CommonProps = {
  variant?: Variant;
  size?: Size;
  /** A round button with the icon alone, given as the child, and its name here: the tooltip and what a screen reader
   *  says. For an icon that speaks for itself (new, edit, delete, close). A bookkeeping step, and anything hard to
   *  undo, keeps a word. */
  iconOnly?: string;
  /** The icon alone on a phone and with this word beside it from sm, where there is room: a page's or a list's own
   *  action (new, upload, export). The icon is the child. */
  phoneIcon?: string;
  className?: string;
  children: React.ReactNode;
};

export function Button({
  variant = "primary",
  size = "md",
  iconOnly,
  phoneIcon,
  className,
  loading = false,
  compact,
  disabled,
  children,
  ...props
}: CommonProps &
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    loading?: boolean;
    /** As ButtonLink's. */
    compact?: boolean;
    ref?: React.Ref<HTMLButtonElement>;
  }) {
  return (
    <PlainButton
      className={cn(
        variant !== "link" &&
          cn(BASE, shape(size, iconOnly, phoneIcon), !loading && variant !== "primary" && DIMMED),
        VARIANTS[variant],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={iconOnly ?? phoneIcon}
      title={iconOnly}
      data-compact={compact || undefined}
      data-icon-only={iconOnly ? "" : phoneIcon ? "phone" : undefined}
      {...props}
    >
      {/* The spinner shares the label's grid cell so a busy button keeps its width. The label stays in layout (invisible) and aria-busy says why. */}
      {loading ? (
        <span className="grid place-items-center">
          <span className="invisible col-start-1 row-start-1 flex items-center gap-2">
            {withWord(children, phoneIcon)}
          </span>
          <Spinner size="sm" className="col-start-1 row-start-1" />
        </span>
      ) : (
        withWord(children, phoneIcon)
      )}
    </PlainButton>
  );
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  iconOnly,
  phoneIcon,
  className,
  children,
  href,
  onClick,
  compact,
  "aria-label": ariaLabel,
}: CommonProps & {
  href: string;
  /** For a list's own + : below sm a large bare mark, with no outline (globals.css). */
  compact?: boolean;
  "aria-label"?: string;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
}) {
  // An address under /api is no page: Link would fetch it ahead of a click, and some of them start a sign-in.
  const Anchor = href.startsWith("/api/") ? "a" : Link;
  return (
    <Anchor
      href={href}
      onClick={onClick}
      aria-label={ariaLabel ?? iconOnly ?? phoneIcon}
      title={iconOnly}
      data-compact={compact || undefined}
      data-icon-only={iconOnly ? "" : phoneIcon ? "phone" : undefined}
      className={cn(
        variant !== "link" && cn(BASE, shape(size, iconOnly, phoneIcon)),
        VARIANTS[variant],
        className,
      )}
    >
      {withWord(children, phoneIcon)}
    </Anchor>
  );
}
