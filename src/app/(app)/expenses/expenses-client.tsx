"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { NewExpenseMenu } from "@/components/new-expense-menu";
import { MenuItem } from "@/components/ui/menu";
import { Card } from "@/components/ui/card";
import { useReminderPicks } from "@/components/reminder-picks";
import { useRole } from "@/components/shell/role-context";
import { canRemindAboutExpense } from "@/lib/domain/reminders";
import { IconCheck, IconDownload } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { DataTable, type Column, type TabFilter } from "@/components/ui/data-table";
import { useScopeSwitch, useUrlTableControls } from "@/lib/data/use-list-query";
import {
  expenseAmountColumn,
  expenseDateColumn,
  expensePaymentTypeColumn,
  expenseReferenceColumn,
  expenseStatusColumn,
  expenseSubmitterColumn,
  expenseTitleColumn,
} from "@/components/columns/expense-columns";
import type { RowPage } from "@/lib/data/list-query";

import type { Expense } from "@/lib/domain/types";
import { useFormat } from "@/lib/ui/use-format";
import { cn } from "@/lib/ui/utils";
import { useBookingColumn } from "./booking-column";
import { EXPENSE_TABS, expenseDefaultTab, type ExpenseScope, type ExpenseTab } from "./scope";

export function ExpensesClient({
  page,
  waiting,
  scope,
  scopes,
  ownBooked,
  canRemind,
  receiptCount,
}: {
  page: RowPage<Expense>;
  /** What waits on the reader under each tab, for its pink count. See
   *  getExpenseTabCounts. */
  waiting: Partial<Record<ExpenseTab, number>>;
  /** Whose utlägg these are, settled by the server. See page.tsx. */
  scope: ExpenseScope;
  /** The scopes this reader has, in the order the track draws them. */
  scopes: ExpenseScope[];
  /** Konterade utlägg this viewer konterade, so may not bokföra. See
   *  getReviewQueue. */
  ownBooked: string[];
  /** Holds SEND_REMINDERS, so the rows can be ticked and reminded about. */
  canRemind: boolean;
  /** How many documents the whole list holds, every page: the count on "Ladda ned alla kvitton". Only on Alla. */
  receiptCount: number;
}) {
  const t = useTranslations("expenses");
  const tPayment = useTranslations("common.payment");
  const { date } = useFormat();
  // The list's state lives in the URL, because the query behind it runs on the
  // server. See useUrlTableControls. `page.rows` is already the page.
  const defaultTab = expenseDefaultTab(scope);
  const controls = useUrlTableControls(page.total, defaultTab);
  const searchParams = useSearchParams();
  const setScope = useScopeSwitch(controls.tab, (s) => expenseDefaultTab(s as ExpenseScope));
  const { user } = useRole();
  const showOwnOnly = scope === "mine";
  // What bookkeeping adds on the section's reading. See booking-column.tsx.
  const booking = useBookingColumn(scope === "all", ownBooked);

  // Bulk reminders: tick the utlägg, then "Påminn". See useReminderPicks.
  const picks = useReminderPicks({
    rows: page.rows,
    enabled: canRemind,
    subject: "expense",
    rowId: (e) => e.id,
    remindable: (e) => canRemindAboutExpense(e, user.id),
    rowLabel: (e) => e.reference ?? e.title,
    // On Alla every row with a document can be ticked for the receipt download too (api/expenses/receipts).
    pickable: scope === "all" ? (e) => e.receipts.length > 0 : undefined,
    actions:
      scope === "all"
        ? (ticked, { main }) => {
            const files = ticked.reduce((n, e) => n + e.receipts.length, 0);
            return files > 0 ? (
              <Button
                variant={main ? "primary" : "secondary"}
                onClick={() => {
                  window.location.href = `/api/expenses/receipts?ids=${ticked
                    .filter((e) => e.receipts.length > 0)
                    .map((e) => e.id)
                    .join(",")}`;
                }}
              >
                <IconDownload className="size-4" />
                {t("downloadPickedReceipts", { count: files })}
              </Button>
            ) : null;
          }
        : undefined,
  });

  // Stage is a tab, the same six on every scope. No predicates: these are names the server matches on (STATUS_TAB in lib/data/expenses.ts).
  // On Mina the stages are named for what the utlägg waits on, since somebody else attests your own.
  const tabLabels = showOwnOnly ? "tabMine" : "tab";
  const tabs: TabFilter = useMemo(
    () =>
      EXPENSE_TABS.map((value) => ({
        value,
        label: t(`${tabLabels}.${value}`),
        badge: waiting[value] || undefined,
        waiting: true,
      })),
    [t, tabLabels, waiting],
  );

  // "Nothing here at all" differs from "nothing matching", asked of the controls since the row count can't tell.
  // The scope is not in this. Only Mina draws it; elsewhere an empty list is just done.
  const narrowed = Boolean(
    controls.query || controls.dateFrom || controls.dateTo || controls.tab !== "all",
  );

  const columns: Column<Expense>[] = useMemo(
    () => [
      picks.column,
      // Verifikation, Typ and Attest show from xl. Below it the first two fold into the title's
      // second line and Attest is on the utlägg's page, so a narrow laptop does not side scroll.
      // The number speaks for itself, so no heading on screen. Kept for screen readers.
      {
        ...expenseReferenceColumn(t("col.verification")),
        header: <span className="sr-only">{t("col.verification")}</span>,
        from: "xl",
      },
      expenseTitleColumn(t("col.title"), { reference: "below-xl", paymentType: "below-xl" }),
      expenseDateColumn(t("col.date"), date),
      {
        ...expensePaymentTypeColumn(t("col.type"), (type) => tPayment(`${type}.label`)),
        from: "xl",
      },
      expenseSubmitterColumn(t("col.submitter"), showOwnOnly),
      expenseStatusColumn(t("col.status")),
      {
        key: "attest",
        header: t("col.attest"),
        // Off the phone row: a line per allocation is a column on a table, not a clause in a summary. It is on the utlägg's page under Fördelning.
        mobile: "hide",
        from: "xl",
        // One line, so a split utlägg is no taller than any other: who attested a single
        // allocation, or how many of several are attested, each one listed on hover.
        cell: (e) => {
          if (e.allocations.length === 0) return <span className="text-muted">-</span>;
          const line = (a: (typeof e.allocations)[number]) =>
            a.approvedById
              ? t("attest.attestedBy", {
                  name: a.approvedByName ?? "-",
                  date: a.approvedAt ? ` ${date(a.approvedAt)}` : "",
                })
              : t("attest.waitingResultUnit", {
                  resultUnit: a.resultUnit ?? t("attest.noResultUnit"),
                });
          const done = e.allocations.filter((a) => a.approvedById).length;
          const single = e.allocations.length === 1 ? e.allocations[0] : null;
          return (
            <span
              className="flex items-center gap-1.5 whitespace-nowrap text-xs"
              title={e.allocations
                .map((a) => (single ? line(a) : `${a.costCenterCode}: ${line(a)}`))
                .join("\n")}
            >
              {/* The slot is kept when empty so a waiting line lines up with an attested one. */}
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                {done === e.allocations.length && <IconCheck className="size-3.5 text-success" />}
              </span>
              {single ? (
                <span className={single.approvedById ? "font-medium" : "text-muted"}>
                  {single.approvedById
                    ? single.approvedByName
                    : (single.resultUnit ?? t("attest.waiting"))}
                </span>
              ) : (
                <span
                  className={cn(
                    "tabular-nums",
                    done === e.allocations.length ? "font-medium" : "text-muted",
                  )}
                >
                  {t("attest.attestedCount", { done, total: e.allocations.length })}
                </span>
              )}
            </span>
          );
        },
      },
      expenseAmountColumn(t("col.amount")),
      ...(booking.column ? [booking.column] : []),
    ],
    [t, tPayment, showOwnOnly, date, picks.column, booking.column],
  );

  return (
    <PageShell
      // Fixed whichever scope shows (the track says which).
      title={t("title")}
      // No description: it pushed the Mina/Alla track onto a line of its own.

      collections={
        scopes.length > 1
          ? {
              label: t("scopeLabel"),
              value: scope,
              options: scopes.map((s) => ({ value: s, label: t(`scope.${s}`) })),
              onChange: setScope,
            }
          : undefined
      }
    >
      <Card>
        <DataTable
          columns={columns}
          rows={page.rows}
          controls={controls}
          tabs={tabs}
          // On the list's own toolbar: it adds a row to what is below it.
          action={
            <>
              {/* Every receipt the list shows, every page of it, as one zip (api/expenses/receipts). Only on Alla:
                  the route serves the whole organisation's utlägg, so it is for whoever may see them all. */}
              {scope === "all" && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    window.location.href = `/api/expenses/receipts?${searchParams.toString()}`;
                  }}
                  title={t("downloadReceiptsHint")}
                  disabled={receiptCount === 0}
                  // On a phone it is in the ⋯ beside the search (phoneMenu).
                  className="max-md:hidden"
                >
                  <IconDownload className="size-4" />
                  {t("downloadAllReceipts", { count: receiptCount })}
                </Button>
              )}
              <NewExpenseMenu variant="primary" compact />
            </>
          }
          // On a phone the + at the end of the search's row, the download in its ⋯.
          compactAction
          phoneMenu={
            scope === "all" ? (
              <MenuItem
                disabled={receiptCount === 0}
                onClick={() => {
                  window.location.href = `/api/expenses/receipts?${searchParams.toString()}`;
                }}
              >
                <IconDownload className="size-4" />
                {t("downloadAllReceipts", { count: receiptCount })}
              </MenuItem>
            ) : undefined
          }
          searchPlaceholder={t("searchPlaceholder")}
          rowKey={(e) => e.id}
          rowHref={(e) => `/expenses/${e.id}`}
          // Konterade by the reader: still listed but held back, the reason on the row's Granska button.
          rowClassName={(e) => (booking.isOwn(e) ? "text-muted [&_td]:opacity-70" : undefined)}
          // Nothing of one's own yet reads differently from a filter that
          // found nothing.
          empty={showOwnOnly && page.total === 0 && !narrowed ? t("emptyTitle") : t("noMatch")}
        />
      </Card>

      {picks.bar}
      {picks.dialog}
      {booking.dialog}
    </PageShell>
  );
}
