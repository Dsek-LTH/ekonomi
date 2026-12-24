"use client";

// The bars pinned to the foot of a long form or sheet: totals, what is missing, and the way out.
import { Fragment } from "react";
import { Button, PlainButton } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { IconCheck } from "@/components/ui/icons";

/**
 * The shell every pinned form bar shares: no box, strip or line of its own, since a card floating over the form's
 * cards read as a card in a card. From md it sticks to the foot of the window, edge to edge, and the page fades out
 * under it, which is what keeps its text readable. On a phone it scrolls with the form (`phone="flow"`, pinned it covered the field
 * being typed in), or is docked to the bottom edge within a thumb's reach (`phone="dock"`, for a page that is mostly
 * tapping).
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
  return (
    // The negative margins reach over the main column's own padding (shell/app-shell.tsx), at the sides and the bottom.
    <div
      className={cn(
        "z-20 -ml-4 mr-[calc(var(--main-pr)*-1)] mt-2 py-3 pl-4 pr-(--main-pr) md:pointer-events-none md:sticky md:bottom-0 md:-mb-20 md:-ml-6 md:bg-gradient-to-t md:from-canvas md:from-65% md:to-transparent md:pb-4 md:pl-6 md:pt-10 md:[&>*]:pointer-events-auto",
        phone === "dock" &&
          "max-md:fixed max-md:inset-x-0 max-md:bottom-(--tab-bar) max-md:m-0 max-md:border-t max-md:border-border max-md:bg-background max-md:px-4 max-md:shadow-[var(--shadow-dock)]",
        className,
      )}
    >
      {children}
    </div>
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
  /** The form's next step. Its icon is the primary button's pink one: a check unless the step says otherwise. */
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
