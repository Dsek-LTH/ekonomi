"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Card } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import { DataTable, type Column, type TabFilter } from "@/components/ui/data-table";
import { useScopeSwitch, useUrlTableControls } from "@/lib/data/use-list-query";
import type { RowPage } from "@/lib/data/list-query";
import { formatSEK } from "@/lib/ui/format";
import type { SupplierInvoiceRow } from "@/lib/data/supplier-invoices";
import { DueLabel, InvoiceStatusPill, useInvoiceTitle } from "./invoice-bits";
import { useListFilters } from "@/components/list-filters";
import type { ListFilterOptions } from "@/lib/domain/list-filters";
import { INVOICE_TABS, invoiceDefaultTab, type InvoiceScope, type InvoiceTab } from "./scope";

export function InvoicesClient({
  page,
  waiting,
  scope,
  scopes,
  canCreate = false,
  filterOptions,
}: {
  /** One page, cut by the server (getInvoicePage). */
  page: RowPage<SupplierInvoiceRow>;
  /** What waits on the reader under each tab, for its pink count. See getInvoiceWaiting. */
  waiting: Partial<Record<InvoiceTab, number>>;
  scope: InvoiceScope;
  scopes: InvoiceScope[];
  /** Triage makes invoices of what is in the Inkorg. */
  canCreate?: boolean;
  /** What the Kostnadsställe, Konto and Projekt dropdowns offer. */
  filterOptions: ListFilterOptions;
}) {
  const t = useTranslations("invoices");
  const title = useInvoiceTitle();
  // The list's state lives in the URL, because the query behind it runs on the server.
  const controls = useUrlTableControls(page.total, invoiceDefaultTab(scope));
  const setScope = useScopeSwitch(controls.tab, (s) => invoiceDefaultTab(s as InvoiceScope));
  const filters = useListFilters(filterOptions);
  // A filter that found nothing reads as a search that found nothing.
  const narrowed = Boolean(
    controls.query || controls.amountMin || controls.amountMax || controls.picks.length,
  );

  const tabs: TabFilter = useMemo(
    () =>
      INVOICE_TABS.map((value) => ({
        value,
        label: t(`tab.${value}`),
        badge: value === "all" ? undefined : waiting[value] || undefined,
        waiting: true,
      })),
    [t, waiting],
  );

  const columns: Column<SupplierInvoiceRow>[] = [
    // As on the utlägg list: the title takes the width the others leave, and each of those is as wide as what it holds.
    // Below xl the number is on the invoice's page.
    {
      key: "reference",
      header: t("col.reference"),
      from: "xl",
      mobile: "hide",
      value: (r) => r.reference ?? "",
      sortable: true,
      searchable: true,
      className: "whitespace-nowrap tabular-nums text-muted",
      cell: (r) => r.reference ?? "-",
    },
    {
      key: "description",
      header: t("col.description"),
      mobile: "title",
      className: "w-full max-w-0",
      value: (r) => [r.description ?? "", r.invoiceNumber ?? "", r.receivedByName ?? ""].join(" "),
      sortable: true,
      searchable: true,
      cell: (r) =>
        r.description ? (
          <span className="block truncate font-medium" title={r.description}>
            {r.description}
          </span>
        ) : (
          <span className="block truncate text-muted">
            {r.receivedByName ? t("fromForwarder", { name: r.receivedByName }) : t("notAllocated")}
          </span>
        ),
      mobileCell: (r) => title(r),
    },
    {
      key: "supplier",
      header: t("col.supplier"),
      mobile: "hide",
      value: (r) => r.supplierName ?? "",
      searchable: true,
      className: "whitespace-nowrap",
      cell: (r) =>
        r.supplierName ? (
          <span className="block max-w-56 truncate" title={r.supplierName}>
            {r.supplierName}
          </span>
        ) : (
          <span className="text-muted">-</span>
        ),
    },
    {
      key: "unit",
      header: t("col.unit"),
      from: "lg",
      mobile: "meta",
      value: (r) => r.resultUnitName ?? "",
      sortable: true,
      searchable: true,
      className: "whitespace-nowrap",
      cell: (r) =>
        r.resultUnitName ? (
          <span className="block max-w-48 truncate text-muted" title={r.resultUnitName}>
            {r.resultUnitName}
          </span>
        ) : (
          <span className="text-muted">-</span>
        ),
    },
    {
      key: "dueDate",
      header: t("col.dueDate"),
      mobile: "meta",
      value: (r) => r.dueDate,
      sortable: true,
      className: "whitespace-nowrap",
      cell: (r) => <DueLabel dueDate={r.dueDate || null} done={r.status === "EXPORTED"} />,
    },
    {
      key: "status",
      header: t("col.status"),
      mobile: "status",
      value: (r) => r.status,
      className: "whitespace-nowrap",
      cell: (r) => <InvoiceStatusPill status={r.status} />,
    },
    {
      key: "amount",
      header: t("col.amount"),
      align: "right",
      mobile: "trailing",
      value: (r) => r.amount ?? 0,
      sortable: true,
      cell: (r) =>
        r.amount == null ? (
          <span className="text-muted">-</span>
        ) : (
          <span className="tabular-nums">{formatSEK(r.amount)}</span>
        ),
    },
  ];

  return (
    <PageShell
      title={t("title")}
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
          filter={filters}
          amountRange
          // On the list's own toolbar, as Nytt utlägg is.
          action={
            canCreate && (
              <ButtonLink href="/invoices/new" size="sm" phoneIcon={t("new.new")} compact>
                <IconPlus className="size-4" />
              </ButtonLink>
            )
          }
          // On a phone the + at the end of the search's row.
          compactAction
          searchPlaceholder={t("searchPlaceholder")}
          rowKey={(r) => r.id}
          rowHref={(r) => `/invoices/${r.id}`}
          // A search that found nothing reads differently from a tab with nothing in it.
          empty={narrowed ? t("noMatch") : t("empty")}
        />
      </Card>
    </PageShell>
  );
}
