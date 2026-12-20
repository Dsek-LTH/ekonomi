"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { REIMBURSEMENT_DEADLINE_DAYS, type SubmitBlocker } from "@/lib/domain/status";
import type { PaymentType } from "@/lib/domain/types";
import { cn } from "@/lib/ui/utils";

// Why the utlägg can't be sent for attest yet, shared by the wizard's last step and the detail page. The
// submit button is not rendered while a blocker stands, so this is all the submitter is given.
const BLOCKER_LINK: Partial<Record<SubmitBlocker, { href: string; label: string }>> = {
  payout: { href: "/profile#utbetalning", label: "common.action.goToProfile" },
};

/** Blockers whose sentence depends on the kind of utlägg (the rule is shared, the wording is not). */
const MILEAGE_WORDING: Partial<Record<SubmitBlocker, string>> = {
  tooLate: "tooLateMileage",
};

export function SubmitBlockerNote({
  blocker,
  paymentType,
  className,
  oneLine = false,
}: {
  blocker: SubmitBlocker;
  /** What kind of utlägg this is about. Only MILEAGE changes anything (MILEAGE_WORDING). */
  paymentType?: PaymentType;
  className?: string;
  /** Kept to one line from md, as in ActionBar. */
  oneLine?: boolean;
}) {
  const t = useTranslations("expenses.submitBlocker");
  const tCommon = useTranslations();
  const link = BLOCKER_LINK[blocker];
  const key = (paymentType === "MILEAGE" && MILEAGE_WORDING[blocker]) || blocker;

  const text = t(key, { days: REIMBURSEMENT_DEADLINE_DAYS });
  const to = link && (
    <Link
      href={link.href}
      className={cn(
        "font-medium underline underline-offset-2",
        "hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current/40",
        oneLine && "shrink-0",
      )}
    >
      {tCommon(link.label)}
    </Link>
  );

  // One line in a form's action bar from md: the sentence truncates, the link never does, since it is the way out.
  if (oneLine) {
    return (
      <p className={cn("flex min-w-0 flex-wrap gap-x-1 md:flex-nowrap", className)} title={text}>
        <span className="min-w-0 md:truncate">{text}</span>
        {to}
      </p>
    );
  }

  return (
    <p className={className}>
      {text}
      {to && <> {to}</>}
    </p>
  );
}
