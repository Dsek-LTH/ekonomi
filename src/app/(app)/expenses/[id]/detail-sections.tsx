"use client";

// The read-only parts of the expense detail page. The interactive parts live with their state in detail-client.tsx.
import { IconPencil } from "@/components/ui/icons";
import { useTranslations } from "next-intl";
import { namedStops } from "@/lib/mileage/claim";
import { Button, ButtonLink } from "@/components/ui/button";
import { PaymentTag } from "@/components/ui/payment-tag";
import { StatusPill } from "@/components/ui/status-pill";
import { Amount } from "@/components/ui/amount";
import { oreToSEK } from "@/lib/domain/money";
import type { Expense } from "@/lib/domain/types";
import { useFormat } from "@/lib/ui/use-format";
import { cn } from "@/lib/ui/utils";
import { formatNumber } from "@/lib/ui/format";
import { bookingTrail } from "@/lib/domain/review";
import { PersonName } from "@/components/ui/avatar";
import {
  AllocationTable,
  AttestedBy,
  FortnoxLine,
  InspectorSection,
  LABEL,
  StripCell,
  VoucherSection,
  type VoucherFact,
} from "@/components/record-card";

/** Where it stands, the amount, date and payment type in ruled columns. The rules are the grid's gap; two to a row on a
 *  phone. First in the card, it drops its top rule and takes the card's top corners. */
export function FactStrip({ expense }: { expense: Expense }) {
  const t = useTranslations("expenses.detail");
  const { date } = useFormat();
  const verification = expense.verification;
  return (
    <div className="grid grid-cols-2 border-t border-divider first:border-t-0 sm:grid-cols-4">
      <StripCell label={t("status")}>
        <span className="flex min-w-0 items-center gap-2">
          <StatusPill status={expense.status} />
          <FortnoxLine
            number={verification?.fortnoxLabel}
            hint={
              verification?.fortnoxLabel && `${t("exportedToFortnox")} ${verification.fortnoxLabel}`
            }
          />
        </span>
      </StripCell>
      <StripCell label={t("amount")}>
        <Amount value={expense.grossAmount} size="md" signed />
      </StripCell>
      {/* A milersättning has no purchase date: the field holds the day it was driven, which the filing deadline runs from. */}
      <StripCell label={expense.paymentType === "MILEAGE" ? t("journeyDate") : t("purchaseDate")}>
        {date(expense.purchaseDate)}
      </StripCell>
      <StripCell label={t("paymentType")}>
        <PaymentTag type={expense.paymentType} />
      </StripCell>
    </div>
  );
}

/** Everything else about the purchase, one label and value per line. The bank row of a card purchase is BankSection in detail-client.tsx. */
export function NotesSection({ expense }: { expense: Expense }) {
  const t = useTranslations("expenses.detail");
  const { date } = useFormat();
  if (!expense.mileage && !expense.deadlineWaiver) return null;
  return (
    <InspectorSection>
      <dl className="space-y-2 text-sm">
        {expense.mileage && <JourneyFacts journey={expense.mileage} />}
        {expense.deadlineWaiver && (
          <Fact label={t("deadlineWaiver")}>
            {t("deadlineWaiverGranted", {
              name: expense.deadlineWaiver.by,
              date: date(expense.deadlineWaiver.at),
            })}
            <span className="mt-0.5 block text-xs italic text-muted">
              {expense.deadlineWaiver.reason}
            </span>
          </Fact>
        )}
      </dl>
    </InspectorSection>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-y-0.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-x-4">
      <dt className={cn(LABEL, "sm:pt-0.5")}>{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** The journey in the page's own language, since the panel can be folded away. The subtraction is set out so a reader can check it. */
function JourneyFacts({ journey }: { journey: NonNullable<Expense["mileage"]> }) {
  const t = useTranslations("mileage");
  const reading = (km: number | null) => (km == null ? "-" : formatNumber(km, 1, 1));
  // Only stops that name a place, or a blank row would draw an arrow pointing at nothing.
  const stops = namedStops(journey.stops);

  return (
    <>
      <Fact label={t("route.label")}>
        {stops.length === 0 ? (
          "-"
        ) : (
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {stops.map((stop, i) => (
              <span key={i} className="flex items-center gap-x-1.5">
                {i > 0 && (
                  <span aria-hidden className="text-muted">
                    →
                  </span>
                )}
                {stop}
              </span>
            ))}
          </span>
        )}
      </Fact>
      <Fact label={t("odometer.label")}>
        <span className="tabular-nums">
          {reading(journey.odometerStart)}
          <span aria-hidden className="mx-1.5 text-muted">
            →
          </span>
          {reading(journey.odometerEnd)}
          <span className="ml-1.5 text-muted">km</span>
        </span>
      </Fact>
      <Fact label={t("distance")}>
        <span className="tabular-nums">
          {journey.km == null ? "-" : t("km", { km: formatNumber(journey.km, 0, 1) })}
          {journey.orePerKm != null && (
            <span className="ml-3 text-xs text-muted">
              {t("rates.perKm", {
                amount: formatNumber(oreToSEK(journey.orePerKm), 2, 2),
              })}
            </span>
          )}
        </span>
      </Fact>
    </>
  );
}

/** What each row of the distribution can do, for the viewer. */
export type AllocationRowActions = {
  /** The utlägg is waiting for attest, so unsigned rows may be signed. */
  canAttest: boolean;
  /** The viewer's own signatures they may still take back. */
  withdrawable: string[];
  onAttest: (id: string) => void;
  onWithdraw: (id: string, costCenter: string) => void;
  /** The row whose button was pressed, while it is under way. */
  pending: string | null;
  busy: boolean;
};

/** The cost distribution. With `rowActions` each row carries its own Attestera / Dra tillbaka, for the skattmästare
 * who should sign only their own units. Given only with more than one row. */
export function AllocationSection({
  allocations,
  rowActions: r,
}: {
  allocations: Expense["allocations"];
  rowActions: AllocationRowActions | null;
}) {
  const t = useTranslations("expenses.detail");
  const name = (a: Expense["allocations"][number]) => `${a.costCenterCode} - ${a.costCenterName}`;

  const withButton = (
    a: Expense["allocations"][number],
    status: React.ReactNode,
    label: string,
    onClick: () => void,
  ) => (
    <span className="flex items-center justify-between gap-3">
      <span className="min-w-0 truncate">{status}</span>
      <Button
        variant="secondary"
        size="sm"
        loading={r?.pending === a.id}
        disabled={r?.busy}
        onClick={onClick}
        className="shrink-0"
      >
        {label}
        <span className="sr-only">{` ${name(a)}`}</span>
      </Button>
    </span>
  );

  return (
    <AllocationTable
      caption={t("distribution")}
      lines={allocations.map((a) => ({
        ...a,
        attest: a.approvedById ? (
          r?.withdrawable.includes(a.id) ? (
            withButton(a, <AttestedBy name={a.approvedByName} />, t("withdrawRow"), () =>
              r.onWithdraw(a.id, name(a)),
            )
          ) : (
            <AttestedBy name={a.approvedByName} />
          )
        ) : r?.canAttest && a.canAttest ? (
          withButton(
            a,
            <span className="font-medium text-purple">{t("yoursToAttest")}</span>,
            t("approve"),
            () => r.onAttest(a.id),
          )
        ) : (
          <span className="text-muted">{a.resultUnit ?? t("awaitingApproval")}</span>
        ),
      }))}
    />
  );
}

/** Who konterade the utlägg and who amended the voucher since (bookingTrail's rule). */
function bookingPeople(revisions: Expense["revisions"]) {
  const trail = bookingTrail(revisions.map((r) => ({ ...r, type: r.action })));
  if (!trail) return null;
  const booker = trail.booked.actor;
  const amenders = [...new Set(trail.amended.map((r) => r.actor).filter((a) => a !== booker))];
  return { booker, at: trail.booked.date, amenders };
}

/** The kontering: the voucher the utlägg was booked as, a column per thing. A line's description is shown only where it differs from the voucher's. */
export function VerificationSection({
  verification,
  expenseId,
  canEdit,
  revisions,
}: {
  verification: NonNullable<Expense["verification"]>;
  expenseId: string;
  canEdit: boolean;
  revisions: Expense["revisions"];
}) {
  const t = useTranslations("expenses.detail");
  const { date, list } = useFormat();
  const people = bookingPeople(revisions);
  // The last export that stood: one undone since does not count.
  const sent = verification.fortnoxLabel
    ? revisions.findLast((r) => r.action === "EXPORTED")
    : undefined;
  const ownText = (d: string | undefined) =>
    d && d.trim() !== verification.description.trim() ? d : undefined;

  // Laid out as the levfaktura's (VoucherSection in components/record-card.tsx).
  const facts: VoucherFact[] = [
    { label: t("voucherDate"), value: date(verification.date) },
    {
      label: t("voucherText"),
      value: <span title={verification.description}>{verification.description}</span>,
    },
  ];

  return (
    <VoucherSection
      title={t("verification")}
      facts={facts}
      action={
        canEdit ? (
          <ButtonLink
            iconOnly={t("amend")}
            href={`/expenses/${expenseId}/book`}
            variant="secondary"
            size="sm"
          >
            <IconPencil className="size-4" />
          </ButtonLink>
        ) : undefined
      }
      lines={verification.lines.map((l) => ({
        key: l.id,
        account: l.account,
        accountName: l.accountName,
        costCenter: l.costCenterCode,
        project: l.project,
        note: ownText(l.description),
        debit: l.debit,
        credit: l.credit,
      }))}
      people={
        people
          ? [
              { label: t("bookedBy"), name: people.booker, date: people.at },
              ...(people.amenders.length > 0
                ? [{ label: t("amendedBy"), name: list(people.amenders) }]
                : []),
              ...(sent?.actor
                ? [
                    {
                      label: t("sentBy"),
                      name: sent.actor,
                      date: verification.exportedAt ?? sent.date,
                    },
                  ]
                : []),
            ]
          : []
      }
    />
  );
}

const EVENT_TONE: Record<string, string> = {
  COST_CENTER_APPROVED: "text-blue",
  APPROVED: "text-blue",
  CHANGES_REQUESTED: "text-danger",
  CORRECTED: "text-warning",
};

/** The history as small print: one line per event, a typed comment under its line. */
export function TimelineSection({ revisions }: { revisions: Expense["revisions"] }) {
  const t = useTranslations("expenses.detail");
  const tEvent = useTranslations("expenses.event");
  const tField = useTranslations("expenses.field");
  const { dateTime } = useFormat();

  // Two event types carry data rather than prose in `comment`: the fields an edit touched, and the voucher an export produced.
  function comment(r: Expense["revisions"][number]): string | undefined {
    if (!r.comment) return undefined;
    if (r.action === "EDITED") {
      return t("editedFields", {
        fields: r.comment
          .split(",")
          .map((f) => (tField.has(f) ? tField(f) : f))
          .join(", "),
      });
    }
    if (r.action === "EXPORTED") return t("voucherComment", { label: r.comment });
    return r.comment;
  }
  return (
    // One step off the card in either theme (surface: canvas is the page's own colour in dark mode), and last in it,
    // so it takes the card's bottom corners.
    <section className="rounded-b-panel border-t border-border bg-surface px-inset py-4">
      <h2 className={cn(LABEL, "mb-2")}>{t("history")}</h2>
      <ol className="space-y-1.5 text-xs">
        {revisions.map((r) => (
          <li
            key={r.id}
            className="grid grid-cols-[minmax(0,1fr)] gap-x-4 sm:grid-cols-[10rem_minmax(0,1fr)]"
          >
            <span className="tabular-nums text-muted">{dateTime(r.date)}</span>
            <span className="min-w-0">
              <span className={cn("font-medium", EVENT_TONE[r.action])}>{tEvent(r.action)}</span>
              <span className="text-muted">
                {" - "}
                <PersonName userId={r.actorId} name={r.actor} />
              </span>
              {r.recipients && r.recipients.length > 0 && (
                <span className="mt-0.5 block text-muted">
                  {t("reminderTo", { names: r.recipients.join(", ") })}
                </span>
              )}
              {r.correction && (
                <span className="mt-0.5 block text-muted">
                  {t(`corrected.${r.correction.field}`, {
                    from: r.correction.from ?? "-",
                    to: r.correction.to ?? "-",
                  })}
                </span>
              )}
              {comment(r) && <span className="mt-0.5 block text-muted">{comment(r)}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
