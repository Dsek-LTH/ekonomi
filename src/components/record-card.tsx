"use client";

// Parts shared by the expense and levfaktura pages (expenses/[id], invoices/[id]).
import { Fragment } from "react";
import { useTranslations } from "next-intl";
import { Amount } from "@/components/ui/amount";
import { IconCheck } from "@/components/ui/icons";
import { cn } from "@/lib/ui/utils";
import { useFormat } from "@/lib/ui/use-format";

/** The small capitals every label and column head on the card is set in. */
export const LABEL = "text-xs font-medium text-muted";

/** One ruled section of the card. `flush` drops side padding for a table running to the card's edges. */
export function InspectorSection({
  title,
  aside,
  action,
  flush = false,
  endsInTable = false,
  children,
}: {
  title?: string;
  /** Beside the title, in body text: the voucher's number and date. */
  aside?: React.ReactNode;
  action?: React.ReactNode;
  flush?: boolean;
  /** The last table row has 8px padding of its own, so the section keeps only 8px under it. */
  endsInTable?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("border-t border-divider pt-4", endsInTable ? "pb-2" : "pb-4")}>
      {(title || action) && (
        <div className="mb-2 flex min-h-6 items-center justify-between gap-3 px-inset">
          <h2 className="flex min-w-0 items-baseline gap-3">
            <span className={LABEL}>{title}</span>
            {aside && <span className="truncate text-sm">{aside}</span>}
          </h2>
          {action}
        </div>
      )}
      <div className={cn(!flush && "px-inset")}>{children}</div>
    </section>
  );
}

/** One cell of the fact strip. `truncate` for plain text that may run long. */
export function StripCell({
  label,
  className,
  truncate = false,
  children,
}: {
  label: string;
  className?: string;
  truncate?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("min-w-0 px-inset py-3", className)}>
      <p className={LABEL}>{label}</p>
      <div className={cn("mt-1 min-w-0 text-sm", truncate && "truncate")}>{children}</div>
    </div>
  );
}

/** Signed by this person, in the attest column. */
export function AttestedBy({ name }: { name?: string | null }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-success">
      <IconCheck className="size-3.5 shrink-0" />
      <span className="truncate">{name}</span>
    </span>
  );
}

export interface AllocationLine {
  id: string;
  costCenterCode: string;
  costCenterName: string;
  comment?: string | null;
  /** In kronor. `null` while the share is not yet known. */
  amount: number | null;
  /** Who attested it, or whose it still is to attest. */
  attest: React.ReactNode;
}

/**
 * The cost distribution as line items with the sum as the last line. The total is added up from the
 * rows, so a mismatching split is visible. On a phone the attest column becomes a line under the row.
 * The attest box is `p-0.5` bigger than it looks (`-m-0.5`) so a button's focus ring is not clipped.
 */
const ATTEST_BOX = "-m-0.5 truncate p-0.5";

export function AllocationTable({ caption, lines }: { caption: string; lines: AllocationLine[] }) {
  const t = useTranslations("common.allocation");
  const total = lines.reduce((sum, l) => sum + (l.amount ?? 0), 0);

  return (
    // 12px above the header and under the last row's text, as in the voucher section.
    <section className="border-t border-divider px-inset pb-1 pt-3">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="text-left">
            <th className={cn(LABEL, "pb-1 pr-3")}>{t("costCenter")}</th>
            <th className={cn(LABEL, "w-32 pb-1 text-right")}>{t("amount")}</th>
            <th className={cn(LABEL, "hidden w-[38%] pb-1 pl-6 sm:table-cell")}>{t("attest")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <Fragment key={l.id}>
              <tr className={cn("align-top", i > 0 && "border-t border-divider")}>
                <td className="pb-0.5 pr-3 pt-2 sm:pb-2">
                  <div className="truncate">
                    <span className="font-medium tabular-nums">{l.costCenterCode}</span>
                    <span className="ml-2 text-muted">{l.costCenterName}</span>
                  </div>
                  {l.comment && <p className="mt-1 text-xs italic text-muted">{l.comment}</p>}
                </td>
                <td className="whitespace-nowrap pb-0.5 pt-2 text-right tabular-nums sm:pb-2">
                  {l.amount == null ? (
                    <span className="text-muted">-</span>
                  ) : (
                    <Amount value={l.amount} signed />
                  )}
                </td>
                <td className="hidden py-2 pl-6 text-xs leading-5 sm:table-cell">
                  <div className={ATTEST_BOX}>{l.attest}</div>
                </td>
              </tr>
              <tr className="sm:hidden">
                <td colSpan={2} className="pb-2 text-xs leading-5">
                  <div className={ATTEST_BOX}>{l.attest}</div>
                </td>
              </tr>
            </Fragment>
          ))}
        </tbody>
        {lines.length > 1 && (
          <tfoot>
            <tr className="border-t border-border font-semibold">
              <td className="py-2 pr-3">{t("total")}</td>
              <td className="whitespace-nowrap py-2 text-right tabular-nums">
                <Amount value={total} signed />
              </td>
              <td className="hidden sm:table-cell" />
            </tr>
          </tfoot>
        )}
      </table>
    </section>
  );
}

export interface VoucherLine {
  key: string;
  account: string;
  accountName: string;
  costCenter?: string | null;
  project?: string | null;
  /** The line's own text, when it says something the voucher's does not. */
  note?: string;
  /** In kronor. A line is a debit or a credit, so one of the two is 0. */
  debit: number;
  credit: number;
}

/**
 * A voucher's lines laid out as a ledger prints them. Below sm, debit and credit become one amount
 * with the side written beside it. The project column shows only when a line has one.
 * Inset, so its rules stop where the allocation table's do rather than at the card's edge.
 */
export function VoucherTable({ lines }: { lines: VoucherLine[] }) {
  const t = useTranslations("common.voucher");
  const hasProject = lines.some((l) => l.project);

  return (
    <div className="px-inset">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="text-left">
            <th className={cn(LABEL, "w-16 pb-1")}>{t("account")}</th>
            <th className={cn(LABEL, "pb-1 pl-3")}>{t("accountName")}</th>
            <th className={cn(LABEL, "hidden w-20 pb-1 pl-3 sm:table-cell")}>
              {t("costCenterShort")}
            </th>
            {hasProject && (
              <th className={cn(LABEL, "hidden w-16 pb-1 pl-3 sm:table-cell")}>
                {t("projectShort")}
              </th>
            )}
            <th className={cn(LABEL, "w-28 pb-1 pl-3 text-right sm:hidden")}>{t("amount")}</th>
            <th className={cn(LABEL, "hidden w-28 pb-1 pl-3 text-right sm:table-cell")}>
              {t("debit")}
            </th>
            <th className={cn(LABEL, "hidden w-28 pb-1 pl-3 text-right sm:table-cell")}>
              {t("credit")}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.key} className={cn("align-top", i > 0 && "border-t border-divider")}>
              <td className="py-2 font-medium tabular-nums">{l.account}</td>
              <td className="py-2 pl-3">
                <span className="block truncate">{l.accountName}</span>
                {l.costCenter && (
                  <span className="block text-xs text-muted sm:hidden">{l.costCenter}</span>
                )}
                {l.project && (
                  <span className="block text-xs text-muted sm:hidden">
                    {t("projectShort")} {l.project}
                  </span>
                )}
                {l.note && <span className="block truncate text-xs text-muted">{l.note}</span>}
              </td>
              <td className="hidden py-2 pl-3 tabular-nums text-muted sm:table-cell">
                {l.costCenter}
              </td>
              {hasProject && (
                <td className="hidden py-2 pl-3 tabular-nums text-muted sm:table-cell">
                  {l.project}
                </td>
              )}
              <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums sm:hidden">
                <Amount value={l.debit || l.credit} />
                <span className="ml-1.5 text-xs text-muted">
                  {l.debit ? t("debitShort") : t("creditShort")}
                </span>
              </td>
              <td className="hidden whitespace-nowrap py-2 pl-3 text-right tabular-nums sm:table-cell">
                {l.debit ? <Amount value={l.debit} /> : null}
              </td>
              <td className="hidden whitespace-nowrap py-2 pl-3 text-right tabular-nums sm:table-cell">
                {l.credit ? <Amount value={l.credit} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One fact about the voucher, as a label and its value. `note` follows the value, small (a check, a warning). */
export interface VoucherFact {
  label: string;
  value: React.ReactNode;
  /** Numbers read off and typed elsewhere, in a fixed-width face. */
  mono?: boolean;
  note?: React.ReactNode;
}

/** Who did a step on it. `date` is left out when several people share the step. */
export interface VoucherPerson {
  label: string;
  name: string;
  date?: string;
}

/** The number a voucher was given in Fortnox, beside the status in a card's fact strip. Who sent it is in the
 * voucher section's people line. Nothing before it is sent. */
export function FortnoxLine({ number, hint }: { number?: string | null; hint?: string }) {
  if (!number) return null;
  return (
    <span title={hint} className="truncate text-sm font-medium tabular-nums">
      {number}
    </span>
  );
}

/**
 * A kontering as it was written, as one section of the card. Shared by utlägg and levfakturor.
 * The facts as label and value pairs (two to a row from sm, one below) open it, with the action beside
 * the first row, then the lines and who konterade. Where it stands in Fortnox is FortnoxLine, in the fact strip.
 */
export function VoucherSection({
  title,
  facts = [],
  action,
  lines,
  people = [],
}: {
  title: string;
  facts?: VoucherFact[];
  action?: React.ReactNode;
  lines: VoucherLine[];
  people?: VoucherPerson[];
}) {
  const { date } = useFormat();
  const hasFacts = facts.length > 0;

  return (
    // With facts the title is for screen readers only: the facts head the section instead of a row of its own.
    <InspectorSection
      title={hasFacts ? undefined : title}
      action={hasFacts ? undefined : action}
      flush
      endsInTable={people.length === 0}
    >
      {hasFacts && (
        <>
          <h2 className="sr-only">{title}</h2>
          {/* 12px from the rule above to the first row's text and from the last row's text to the rule below: the rows' own padding is for the dividers between them. */}
          <div className="mx-inset -mt-3 mb-1 flex items-start gap-3">
            {/* Two pairs to a row from sm, a divider between rows and none between the columns: the gap
            holds the columns apart. */}
            <dl className="grid min-w-0 flex-1 gap-x-8 text-sm sm:grid-cols-2">
              {facts.map((f) => (
                <div
                  key={f.label}
                  className="flex min-w-0 items-baseline gap-4 border-t border-divider py-2 first:border-t-0 sm:nth-2:border-t-0"
                >
                  <dt className={cn(LABEL, "w-28 shrink-0")}>{f.label}</dt>
                  <dd className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className={cn("min-w-0 truncate tabular-nums", f.mono && "font-mono")}>
                      {f.value}
                    </span>
                    {f.note && <span className="shrink-0 text-xs">{f.note}</span>}
                  </dd>
                </div>
              ))}
            </dl>
            {/* Centred on the first row: 36px tall, the button 32px from sm and 36px below. */}
            {action && <div className="shrink-0 sm:pt-0.5">{action}</div>}
          </div>
          {/* A rule over the table's header so the lines read as their own block. */}
          <div className="mx-inset mb-3 border-t border-divider" />
        </>
      )}
      <VoucherTable lines={lines} />
      {people.length > 0 && (
        <dl className="mx-inset flex flex-wrap gap-x-8 gap-y-1 border-t border-divider pt-3 text-xs">
          {people.map((p) => (
            <div key={p.label} className="flex items-baseline gap-2">
              <dt className={LABEL}>{p.label}</dt>
              <dd>
                <span className="font-medium">{p.name}</span>
                {p.date && (
                  <span className="text-muted">
                    , <span className="tabular-nums">{date(p.date)}</span>
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </InspectorSection>
  );
}
