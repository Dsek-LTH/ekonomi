"use client";

import { IconCheck, IconBook, IconSync } from "@/components/ui/icons";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, ButtonLink } from "@/components/ui/button";
import type { Column } from "@/components/ui/data-table";
import { Tooltip } from "@/components/ui/tooltip";
import { useRole } from "@/components/shell/role-context";
import { canBookkeep, canUnexport } from "@/lib/domain/permissions";
import { expenseLabel } from "@/lib/domain/reference";
import type { PresentUser } from "@/lib/domain/presence";
import type { ExportLockView } from "@/lib/domain/export-claim";
import type { Expense } from "@/lib/domain/types";
import { useFormat } from "@/lib/ui/use-format";
import { cn } from "@/lib/ui/utils";
import { useLiveBookkeeping } from "./use-live-bookkeeping";
import { ExportResolveDialog } from "@/components/export-resolve-dialog";

/** Amber and pulsing while under way, red and still when stuck waiting on a person. */
function CornerDot({ tone }: { tone: "warning" | "danger" }) {
  const fill = tone === "warning" ? "bg-warning" : "bg-danger";
  return (
    <span aria-hidden className="pointer-events-none absolute -right-1 -top-1 flex size-2.5">
      {tone === "warning" && (
        <span
          className={cn(
            "absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:hidden",
            fill,
          )}
        />
      )}
      <span
        className={cn("relative inline-flex size-2.5 rounded-full ring-2 ring-surface", fill)}
      />
    </span>
  );
}

/** The treasury's column: Bokför on an attested utlägg, review on a konterat one, the voucher once in Fortnox.
 * `enabled` false polls nothing and adds no column. */
export function useBookingColumn(
  enabled: boolean,
  /** Konterade by the reader, so not theirs to bokföra (see reviewBlocker). */
  ownBooked: readonly string[] = [],
): {
  column: Column<Expense> | null;
  dialog: React.ReactNode;
  /** Whether a row is konterat and was konterat by the reader. */
  isOwn: (e: Expense) => boolean;
} {
  const t = useTranslations("bookkeeping");
  const { list } = useFormat();
  const { user } = useRole();
  const live = useLiveBookkeeping(enabled);
  const bookings = live.booking;
  const [resolving, setResolving] = useState<Expense | null>(null);

  const bookingHint = (users: PresentUser[]) =>
    t("bookingNowTitle", { names: list(users.map((u) => u.name)) });
  const reviewingHint = (users: PresentUser[]) =>
    t("reviewingNowTitle", { names: list(users.map((u) => u.name)) });
  const exportHint = (v: ExportLockView) => {
    const name = v.by?.name ?? t("someone");
    return v.lock === "exporting" ? t("exportingNow", { name }) : t("exportUncertain", { name });
  };
  // Looking into an export that ended without an answer is EXPORT_UNDO's, the
  // same authority as unexporting. See app/api/expenses/[id]/export/resolve.
  const mayResolve = canUnexport(user.capabilities);
  // A revisor reads the list too. The buttons into booking and the review are
  // not theirs; the row itself still opens the utlägg.
  const mayBook = canBookkeep(user.capabilities);

  const isOwn = (e: Expense) => enabled && e.status === "BOOKED" && ownBooked.includes(e.id);

  if (!enabled) return { column: null, dialog: null, isOwn };

  const column: Column<Expense> = {
    key: "actions",
    header: "",
    align: "right",
    // Not on a phone's row: the row opens the utlägg, whose page has Kontera and Bokför.
    mobile: "hide",
    cell: (e) => (
      <div className="relative">
        {mayBook && e.status === "APPROVED" && (
          // Said, not enforced: the booking screen asks before saving over a colleague.
          <Tooltip label={bookings[e.id] ? bookingHint(bookings[e.id]) : null}>
            {/* White, not pink: one per row of a long list, and the pink is kept for the page's own next step. */}
            <ButtonLink href={`/expenses/${e.id}/book`} size="xs" variant="secondary">
              <IconCheck className="size-3.5" />
              {t("book")}
              {bookings[e.id] && <span className="sr-only">{bookingHint(bookings[e.id])}</span>}
            </ButtonLink>
            {bookings[e.id] && <CornerDot tone="warning" />}
          </Tooltip>
        )}
        {mayBook &&
          e.status === "BOOKED" &&
          (() => {
            // Bokföring happens on the utlägg's page, not here. An uncertain lock is still resolved from here.
            const locked = live.exporting[e.id];
            // The reader konterade it: the two-person rule hands bokföring to somebody else. Dead, with the reason on hover.
            if (isOwn(e)) {
              return (
                <Tooltip label={t("review.ownBooking")}>
                  <Button size="xs" variant="secondary" disabled>
                    <IconBook className="size-3.5" />
                    {t("review.open")}
                    <span className="sr-only">{`. ${t("review.ownBooking")}`}</span>
                  </Button>
                </Tooltip>
              );
            }
            if (locked?.lock === "uncertain" && mayResolve) {
              return (
                <Tooltip label={exportHint(locked)}>
                  <Button size="xs" variant="secondary" onClick={() => setResolving(e)}>
                    <IconSync className="size-3.5" />
                    {t("resolveExport")}
                  </Button>
                  <CornerDot tone="danger" />
                </Tooltip>
              );
            }
            // Somebody else granskar it. Said, not enforced.
            const reviewers = live.reviewing[e.id];
            const hint = locked ? exportHint(locked) : reviewers ? reviewingHint(reviewers) : null;
            return (
              <Tooltip label={hint}>
                <ButtonLink href={`/expenses/${e.id}`} size="xs" variant="secondary">
                  <IconBook className="size-3.5" />
                  {t("review.open")}
                  {hint && <span className="sr-only">{hint}</span>}
                </ButtonLink>
                {locked ? (
                  <CornerDot tone={locked.lock === "exporting" ? "warning" : "danger"} />
                ) : (
                  reviewers && <CornerDot tone="warning" />
                )}
              </Tooltip>
            );
          })()}
        {e.status === "EXPORTED" && e.verification?.fortnoxLabel && (
          <span className="text-xs text-muted">
            {t("voucherLabel", { label: e.verification.fortnoxLabel })}
          </span>
        )}
      </div>
    ),
  };

  const dialog = resolving && (
    <ExportResolveDialog
      record="expense"
      id={resolving.id}
      label={expenseLabel(resolving)}
      by={live.exporting[resolving.id]?.by?.name ?? null}
      onClose={() => setResolving(null)}
      onResolved={() => {
        setResolving(null);
        live.refresh();
      }}
    />
  );

  return { column, dialog, isOwn };
}
