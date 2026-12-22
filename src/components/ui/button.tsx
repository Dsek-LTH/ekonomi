import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { Spinner } from "./spinner";

type Variant =
  "primary" | "secondary" | "soft" | "ghost" | "quiet" | "danger" | "dangerOutline" | "link";
type Size = "xs" | "sm" | "md" | "lg";

/**
 * The pink hue: the third of the three looks a button may have (the pink disc, white, this). The sidebar's current
 * page wears it too. Also for anything chosen that is drawn by hand (a segment, a choice card), so a selected thing
 * is never black.
 */
export const SOFT_FILL = "bg-action-from/15 text-foreground";
export const SOFT_HOVER = "hover:bg-action-from/25";
/** A text-only button's hover: a faint pink hue, so not even a hover turns a button grey. */
export const TEXT_HOVER = "hover:bg-action-from/10";

// A primary button is a white pill with its icon in a pink disc (.action-pill in globals.css), as a list's Nytt utlägg
// first was: every primary button carries an icon for it. Secondary is white and square, soft the pink hue. Ghost
// and quiet are text, with the faint hue on hover. Danger is red, which is a warning and not a fourth colour.
const VARIANTS: Record<Variant, string> = {
  primary: "action-pill border active:scale-[0.98]",
  // On a dark ground a white button is a lighter grey block (the hover grey), outline kept, so it holds its own beside a
  // pink one. Hover lifts it one step more. Light stays white.
  secondary:
    "bg-background dark:bg-hover text-foreground border border-border-control hover:bg-hover dark:hover:bg-[color-mix(in_srgb,var(--color-hover),white_7%)] active:scale-[0.98]",
  soft: `${SOFT_FILL} ${SOFT_HOVER} active:scale-[0.98]`,
  ghost: `text-foreground ${TEXT_HOVER}`,
  quiet: `text-foreground ${TEXT_HOVER}`,
  danger: "bg-danger text-on-danger hover:bg-danger-hover active:scale-[0.98]",
  dangerOutline:
    "bg-background dark:bg-hover text-danger border border-border-control hover:bg-danger-soft dark:hover:bg-danger-soft hover:border-danger",
  link: "font-medium link disabled:opacity-40",
};

// One height for every control that can sit beside another: 36px on a phone, 32px from sm up, the same as a field
// (CONTROL_SIZES in ui/field.tsx), a menu button and the collection switch. sm and md differ only in padding, so a
// button never comes out shorter than the input next to it. xs is the exception: an action inside a table row,
// where nothing sits beside it and the row's height is the point. Still 32px on a phone, for the thumb.
const SIZES: Record<Size, string> = {
  xs: "h-8 gap-1.5 px-2 text-xs sm:h-6",
  sm: "h-9 px-2.5 text-sm sm:h-8",
  md: "h-9 px-3 text-sm sm:h-8",
  lg: "h-9 px-4 text-sm",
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
// The corner is apart from BASE (see `pill`): two radius classes in one list are settled by stylesheet order.
const BASE =
  "inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 ease-[var(--ease-out-quint)] disabled:pointer-events-none whitespace-nowrap";
const DIMMED = "disabled:opacity-40";
// A disabled pink button is grey, not a paler pink: faded, the brand colour reads as broken rather than unavailable,
// and the label on it was hard to read. Grey with its label in muted ink says "not yet" and stays legible.
const PRIMARY_DISABLED = "disabled:bg-surface disabled:text-muted disabled:border-border-control";

// The size, and the corner: a pill trades the size's padding for 14px ends, where a pill's curve takes room. Swapped
// rather than added, as two padding classes in one list are also settled by stylesheet order.
const shape = (size: Size, pill: boolean) =>
  pill
    ? cn(SIZES[size].replace(/\bpx-\S+/, ""), "rounded-full px-3.5")
    : cn(SIZES[size], "rounded-control");

type CommonProps = {
  variant?: Variant;
  size?: Size;
  /** Fully round, with wider ends for the curve. Every primary button is one; another variant may be asked for it. */
  pill?: boolean;
  className?: string;
  children: React.ReactNode;
};

// The spinner shares the label's grid cell so a busy button keeps its width. The label stays in layout (invisible) and aria-busy says why.
const BUSY_SPINNER: Record<Size, "sm" | "md"> = { xs: "sm", sm: "sm", md: "sm", lg: "md" };

export function Button({
  variant = "primary",
  size = "md",
  pill: pillProp,
  className,
  loading = false,
  disabled,
  children,
  ...props
}: CommonProps &
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    loading?: boolean;
    ref?: React.Ref<HTMLButtonElement>;
  }) {
  return (
    <PlainButton
      className={cn(
        variant !== "link" &&
          cn(
            BASE,
            shape(size, pillProp ?? variant === "primary"),
            !loading && (variant === "primary" ? PRIMARY_DISABLED : DIMMED),
          ),
        VARIANTS[variant],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-size={size}
      {...props}
    >
      {loading ? (
        <span className="grid place-items-center">
          <span className="invisible col-start-1 row-start-1 flex items-center gap-2">
            {children}
          </span>
          <Spinner size={BUSY_SPINNER[size]} className="col-start-1 row-start-1" />
        </span>
      ) : (
        children
      )}
    </PlainButton>
  );
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  pill: pillProp,
  className,
  children,
  href,
  replace,
  onClick,
}: CommonProps & {
  href: string;
  replace?: boolean;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
}) {
  return (
    <Link
      href={href}
      replace={replace}
      onClick={onClick}
      data-size={size}
      className={cn(
        variant !== "link" && cn(BASE, shape(size, pillProp ?? variant === "primary"), DIMMED),
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </Link>
  );
}
