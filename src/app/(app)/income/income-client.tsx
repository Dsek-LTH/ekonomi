"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { useConfirm } from "@/components/confirm-dialog";
import { PageShell } from "@/components/page-shell";
import { useProgressRouter } from "@/components/shell/route-progress";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { Amount } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, type Column, type TabFilter } from "@/components/ui/data-table";
import { IconDots, IconDownload, IconUpload, IconCheck, IconBook } from "@/components/ui/icons";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { Tag } from "@/components/ui/status-pill";
import { useUrlTableControls } from "@/lib/data/use-list-query";
import type { RowPage } from "@/lib/data/list-query";
import { useFormat } from "@/lib/ui/use-format";
import type { IncomeReportRow } from "@/lib/data/income";
import type { IncomeSettingsRow } from "@/lib/data/income-config";
import type { AccountRecord, CostCenter, ProjectRecord } from "@/lib/domain/types";
import type { IncomeSetupStep } from "@/lib/income/setup";
import { incomeDayHref, type IncomeSourceSlug } from "@/lib/income/source-slug";

import { FetchDialog, FetchPanel, fetchTitleKey } from "./fetch-panel";
import { IncomeSetupNotice } from "./setup-notice";
import { INCOME_TABS, type IncomeTab } from "./tabs";
import { dayVoucher, lineFindings } from "./voucher-draft";

export default function IncomeClient({
  slug,
  page,
  backlog,
  empty,
  defaultTab,
  canBook,
  canManage,
  viewerId,
  exemptOwn,
  settings,
  accounts,
  costCenters,
  projects,
  setup,
  canSetUp,
}: {
  slug: IncomeSourceSlug;
  /** One page, cut by the server (getIncomePage). */
  page: RowPage<IncomeReportRow>;
  /** Every day still to kontera or export, for the bulk buttons (getIncomeBacklog). Empty for a revisor. */
  backlog: IncomeReportRow[];
  /** No day has been brought in for this source yet. */
  empty: boolean;
  defaultTab: IncomeTab;
  canBook: boolean;
  canManage: boolean;
  viewerId: string;
  exemptOwn: boolean;
  settings: IncomeSettingsRow;
  accounts: AccountRecord[];
  costCenters: CostCenter[];
  projects: ProjectRecord[];
  setup: IncomeSetupStep[];
  canSetUp: boolean;
}) {
  const t = useTranslations("income");
  const { date: formatDate } = useFormat();
  const notify = useNotify();
  const confirm = useConfirm();
  const router = useProgressRouter();
  const { pending, mutate } = useMutation();
  // The list's state lives in the URL, because the query behind it runs on the server.
  const controls = useUrlTableControls(page.total, defaultTab);
  const [fetchOpen, setFetchOpen] = useState(false);
  const source = slug === "swish" ? "SWISH" : "ZETTLE";
  const ready = setup.every((s) => !s.blocksFetch);

  const voucherOf = (r: IncomeReportRow) =>
    dayVoucher({ report: r, settings, accounts, costCenters, projects });
  const own = (r: IncomeReportRow) => !exemptOwn && r.bookedBy.includes(viewerId);

  const clean = backlog.filter((r) => {
    if (r.status !== "DRAFT" || r.legacy) return false;
    const f = lineFindings(r, costCenters);
    return voucherOf(r).canBook && f.unplaced === 0 && !r.existingVoucher;
  });
  const reviewable = backlog.filter((r) => r.status === "BOOKED" && !r.exportLock && !own(r));

  /** Many days one at a time, in date order, stopping at the first that fails, so a failure halfway reads as "these went, that stopped it". */
  async function runAll(days: IncomeReportRow[], step: "book" | "export", key: string) {
    let done = 0;
    const unattached: string[] = [];
    for (const r of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
      const ok = await mutate<{ attachWarning?: string | null }>(
        `/api/income/reports/${r.id}/${step}`,
        {
          key,
          body: {},
          error: t(step === "book" ? "bookFailed" : "exportFailed"),
          refresh: false,
        },
      );
      if (!ok) break;
      done++;
      if (ok.attachWarning) unattached.push(formatDate(r.date));
    }
    const summary = t(`bulk.${step}Done`, { count: done, total: days.length });
    if (unattached.length > 0) {
      // Not reloaded, or the days to attach by hand would be gone before anybody had read them.
      notify.info(`${summary} ${t("bulk.unattached", { days: unattached.join(", ") })}`);
      router.refresh();
      return;
    }
    notify.success(summary);
    window.location.reload();
  }

  async function unexport(r: IncomeReportRow) {
    const ok = await confirm({
      title: t("undo.unexportTitle"),
      message: t("undo.unexportBody", { voucher: r.voucherLabel ?? "" }),
      confirmLabel: t("undo.unexportConfirm"),
      tone: "danger",
    });
    if (!ok) return;
    await mutate(`/api/income/reports/${r.id}/unexport`, {
      key: `unexport-${r.id}`,
      error: t("undo.failed"),
      success: t("undo.unexportDone"),
    });
  }

  async function reopen(r: IncomeReportRow) {
    const ok = await confirm({
      title: t("undo.reopenTitle"),
      message: t("undo.reopenBody"),
      confirmLabel: t("undo.reopenConfirm"),
    });
    if (!ok) return;
    await mutate(`/api/income/reports/${r.id}/reopen`, {
      key: `reopen-${r.id}`,
      error: t("undo.failed"),
      success: t("undo.reopenDone"),
    });
  }

  async function remove(r: IncomeReportRow) {
    const ok = await confirm({
      title: t("undo.deleteTitle", { date: formatDate(r.date) }),
      message: t("undo.deleteBody", { unit: r.unitNames.join(", ") || t(`source.${r.source}`) }),
      confirmLabel: t("undo.deleteConfirm"),
      tone: "danger",
    });
    if (!ok) return;
    await mutate(`/api/income/reports/${r.id}`, {
      key: `delete-${r.id}`,
      method: "DELETE",
      error: t("undo.failed"),
      success: t("undo.deleteDone"),
    });
  }

  const tabs: TabFilter = INCOME_TABS.map((value) => ({ value, label: t(`tab.${value}`) }));

  function needs(r: IncomeReportRow) {
    if (r.status === "EXPORTED") {
      return r.voucherLabel ? <span className="tabular-nums">{r.voucherLabel}</span> : "-";
    }
    if (r.exportLock) {
      return (
        <Tag tone="warning">
          {t(r.exportLock.lock === "exporting" ? "lock.exportingShort" : "lock.uncertainShort")}
        </Tag>
      );
    }
    if (r.status === "BOOKED") {
      return (
        <span className="text-muted">
          {t("list.bookedBy", { name: r.reviewedByName ?? "-" })}
          {own(r) && ` - ${t("list.ownBooking")}`}
        </span>
      );
    }
    const f = lineFindings(r, costCenters);
    const v = voucherOf(r);
    const tags = [
      r.duplicateOf && (
        <Tag key="d" tone="warning">
          {t("review.alreadyBookedShort")}
        </Tag>
      ),
      r.existingVoucher && (
        <Tag key="e" tone="warning">
          {t("review.inFortnox", { voucher: r.existingVoucher })}
        </Tag>
      ),
      f.unplaced > 0 && (
        <Tag key="u" tone="warning">
          {t("review.unplacedShort", { count: f.unplaced })}
        </Tag>
      ),
      f.noCostCenter > 0 && (
        <Tag key="c" tone="warning">
          {t("review.noCostCenterShort", { count: f.noCostCenter })}
        </Tag>
      ),
      r.manual?.stale && (
        <Tag key="m" tone="warning">
          {t("list.manualStale")}
        </Tag>
      ),
    ].filter(Boolean);
    if (tags.length > 0) return <span className="flex flex-wrap gap-1">{tags}</span>;
    if (v.blocker)
      return (
        <span className="text-xs text-warning">
          {t(`blocker.${v.blocker}`, { account: v.clearing })}
        </span>
      );
    return <Tag tone="success">{t("list.ready")}</Tag>;
  }

  const columns: Column<IncomeReportRow>[] = [
    {
      key: "date",
      mobile: "meta",
      mobileOrder: 1,
      header: t("table.date"),
      value: (r) => r.date,
      sortable: true,
      dateRange: true,
      className: "whitespace-nowrap",
      cell: (r) => formatDate(r.date),
    },
    {
      key: "units",
      header: t("table.units"),
      value: (r) => r.unitNames.join(", "),
      // Not sortable: the names come from the day's lines, so the database has no one value to order by.
      searchable: true,
      mobile: "title",
      cell: (r) => (
        <span className="block truncate font-medium">
          {r.unitNames.join(", ") || (r.source === "ZETTLE_FEE" ? t("table.fees") : "-")}
        </span>
      ),
    },
    {
      key: "costCenter",
      mobile: "hide",
      header: t("table.costCenter"),
      value: (r) => r.costCenterCodes.join(", "),
      searchable: true,
      className: "tabular-nums",
      cell: (r) => <span className="block truncate">{r.costCenterCodes.join(", ") || "-"}</span>,
    },
    {
      key: "needs",
      mobile: "status",
      header: t("table.needs"),
      value: (r) => r.status,
      cell: needs,
    },
    {
      key: "total",
      header: t("table.total"),
      value: (r) => r.total,
      sortable: true,
      align: "right",
      mobile: "trailing",
      cell: (r) => <Amount value={r.total} />,
    },
    {
      key: "actions",
      header: "",
      align: "right",
      mobile: "actions",
      cell: (r) => {
        const canDelete =
          r.status === "DRAFT" ? canBook : canManage && r.status === "BOOKED" && !r.exportLock;
        const canUnexport = canManage && r.status === "EXPORTED";
        const canReopen = canManage && r.status === "BOOKED" && !r.legacy && !r.exportLock;
        if (!canDelete && !canUnexport && !canReopen) return null;
        return (
          <Menu
            label={t("actions.more")}
            iconOnly
            variant="ghost"
            icon={<IconDots className="size-4" />}
            disabled={pending != null && pending.endsWith(r.id)}
          >
            {canUnexport && <MenuItem onClick={() => unexport(r)}>{t("undo.unexport")}</MenuItem>}
            {canReopen && <MenuItem onClick={() => reopen(r)}>{t("undo.reopen")}</MenuItem>}
            {canReopen && canDelete && <MenuSeparator />}
            {canDelete && (
              <MenuItem onClick={() => remove(r)} danger>
                {t("undo.delete")}
              </MenuItem>
            )}
          </Menu>
        );
      },
    },
  ];

  const FetchIcon = source === "SWISH" ? IconUpload : IconDownload;

  return (
    <PageShell title={t(`page.${slug}`)}>
      <IncomeSetupNotice steps={setup} canSetUp={canSetUp} />

      {fetchOpen && (
        <FetchDialog source={source} ready={ready} onClose={() => setFetchOpen(false)} />
      )}

      {empty && canBook ? (
        // Nothing yet, so bringing days in is the only thing to do: the form is the page.
        <FetchPanel source={source} ready={ready} />
      ) : (
        <Card>
          <DataTable
            action={
              canBook ? (
                <>
                  {controls.tab === "book" && clean.length > 0 && (
                    <Button
                      variant="secondary"
                      onClick={() => runAll(clean, "book", "bookAll")}
                      loading={pending === "bookAll"}
                    >
                      <IconCheck className="size-4" />
                      {t("bulk.book", { count: clean.length })}
                    </Button>
                  )}
                  {controls.tab === "export" && reviewable.length > 0 && (
                    <Button
                      variant="secondary"
                      onClick={() => runAll(reviewable, "export", "exportAll")}
                      loading={pending === "exportAll"}
                    >
                      <IconBook className="size-4" />
                      {t("bulk.export", { count: reviewable.length })}
                    </Button>
                  )}
                  <Button phoneIcon={t(fetchTitleKey(source))} onClick={() => setFetchOpen(true)}>
                    <FetchIcon className="size-4" />
                  </Button>
                </>
              ) : undefined
            }
            columns={columns}
            rows={page.rows}
            controls={controls}
            tabs={tabs}
            searchPlaceholder={t("booked.searchPlaceholder")}
            rowKey={(r) => r.id}
            rowHref={incomeDayHref}
            empty={t("empty.noMatch")}
          />
        </Card>
      )}
    </PageShell>
  );
}
