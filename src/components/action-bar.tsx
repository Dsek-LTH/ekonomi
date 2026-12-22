"use client";

// The bars pinned to the foot of a long form or sheet: totals, what is missing, and the way out.
import { Fragment, useEffect, useState } from "react";
import { Button, PlainButton } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { IconCheck } from "@/components/ui/icons";

/**
 * The shell every pinned form bar shares. From md it sticks to the foot of the window while the page runs on under
 * it: the page fades out above it and the bar turns to frosted glass. Resting at the end of a page that fits, it is a
 * plain card. On a phone it scrolls with the form (`phone="flow"`, pinned it covered the field being typed in), or is
 * docked to the bottom edge within a thumb's reach (`phone="dock"`, for a page that is mostly tapping).
 */
export function PinnedBar({
  phone = "flow",
  className,
  children,
}: {
  phone?: "flow" | "dock";
  /** The layout of what is inside the bar. */
  className?: string;
  children: React.ReactNode;
}) {
  const { stuck: pinned, sentinel } = useStuck();
  const wide = useWide();
  const stuck = pinned && wide;
  const dock = phone === "dock";
  return (
    // While `stuck` only: the negative bottom margin hands back the main column's bottom padding (shell/app-shell.tsx).
    <>
      <div
        className={cn(
          "pointer-events-none z-20 -mx-2 mt-4 px-2 md:sticky md:bottom-0 md:-mb-17 md:pb-3",
          dock && "max-md:fixed max-md:inset-x-0 max-md:bottom-(--tab-bar) max-md:m-0 max-md:p-0",
          stuck && "bg-gradient-to-t from-canvas from-60% to-transparent",
        )}
      >
        {stuck && (
          <div
            aria-hidden
            className="absolute inset-x-0 bottom-full h-8 bg-gradient-to-t from-canvas to-transparent"
          />
        )}
        <div
          className={cn(
            "pointer-events-auto rounded-panel border px-inset py-3 transition-shadow",
            stuck
              ? "border-border bg-background/80 shadow-[0_-8px_32px_-8px_rgb(0_0_0/0.18),0_2px_8px_-2px_rgb(0_0_0/0.08)] backdrop-blur-xl backdrop-saturate-150"
              : "border-edge bg-background shadow-card",
            dock &&
              "max-md:rounded-none max-md:border-x-0 max-md:border-b-0 max-md:px-4 max-md:shadow-[var(--shadow-dock)]",
            className,
          )}
        >
          {children}
        </div>
      </div>
      <div ref={sentinel} aria-hidden className="h-px" />
    </>
  );
}

/** Something still to fill in: a name, or a name that takes the reader to the field. */
export type MissingItem = string | { label: string; go: () => void };

/** Pinned to the foot of the form: what this utlägg comes to, what is missing before it can be sent, and the two ways out. */
export function ActionBar({
  summary,
  missing,
  missingLabel,
  note,
  onSave,
  saveLabel,
  saveDisabled,
  saving,
  submit,
}: {
  summary: React.ReactNode;
  /** Short names of what is still to fill in. Empty once nothing is. */
  missing: MissingItem[];
  /** "Saknas", what the list is led by. */
  missingLabel: string;
  /** Anything else stopping it, said in full (too old, no payout account). */
  note?: React.ReactNode;
  /** Left out where there is nothing to keep as a draft (a levfaktura). */
  onSave?: () => void;
  saveLabel?: string;
  saveDisabled?: boolean;
  saving?: boolean;
  /** Left out where the utlägg can no longer be sent from here. */
  /** The form's next step. Its icon sits in the primary button's pink disc: a check unless the step says otherwise. */
  submit?: {
    label: string;
    onClick: () => void;
    disabled: boolean;
    loading: boolean;
    icon?: React.ReactNode;
  };
}) {
  return (
    // A column on a phone, the buttons sharing a row under the text.
    <PinnedBar className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:gap-x-4">
      {/* From md, as tall as the summary and its line under it, there or not, so the bar keeps its height while the
          form is filled in. With no line the summary stands in the middle, level with the buttons. */}
      <div className="flex min-w-0 flex-col text-sm md:min-h-[2.375rem] md:flex-1 md:justify-center">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{summary}</div>
        {/* One line from md. A note too long for it truncates (the form says it in full where it applies, such as under
            the date). */}
        {(missing.length > 0 || note) && (
          <div className="mt-0.5 flex min-w-0 text-xs md:h-4 md:items-center md:overflow-hidden">
            {missing.length > 0 ? (
              <p className="min-w-0 text-warning md:truncate">
                {`${missingLabel}: `}
                {missing.map((item, i) => (
                  <Fragment key={typeof item === "string" ? item : item.label}>
                    {i > 0 && ", "}
                    {typeof item === "string" ? (
                      item
                    ) : (
                      // Dotted until hovered: a way to the field, quieter than a link in a line that is a warning.
                      <PlainButton
                        onClick={item.go}
                        className="underline decoration-dotted underline-offset-2 hover:decoration-solid"
                      >
                        {item.label}
                      </PlainButton>
                    )}
                  </Fragment>
                ))}
              </p>
            ) : (
              note
            )}
          </div>
        )}
      </div>
      <div className="flex gap-2.5 md:shrink-0">
        {onSave && (
          <Button
            variant="secondary"
            onClick={onSave}
            loading={saving}
            disabled={saveDisabled}
            className="flex-1 md:flex-none"
          >
            {saveLabel}
          </Button>
        )}
        {submit && (
          <Button
            onClick={submit.onClick}
            loading={submit.loading}
            disabled={submit.disabled}
            className="flex-1 md:flex-none"
          >
            {submit.icon ?? <IconCheck className="size-4" />}
            {submit.label}
          </Button>
        )}
      </div>
    </PinnedBar>
  );
}

/** The last row of a card, stuck to the foot of the window while the card runs on under it. */
export function CardFooterBar({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "sticky bottom-(--tab-bar) z-10 flex flex-wrap items-center justify-between gap-3 rounded-b-panel border-t border-divider bg-background px-inset py-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** From md, where the bar is pinned. Only ever true in the browser. */
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setWide(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return wide;
}

/** Whether the bar is pinned over the form, as against resting at the end of a page that fits. Told by a pixel placed where the bar would sit unstuck. */
function useStuck() {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!node) return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting));
    io.observe(node);
    return () => io.disconnect();
  }, [node]);
  return { stuck, sentinel: setNode };
}
