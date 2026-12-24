"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { useMutation } from "@/components/shell/use-mutation";
import { Amount } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ClientDataTable, type ClientTabFilter } from "@/components/ui/client-data-table";
import type { Column } from "@/components/ui/data-table";
import { Field, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Tag } from "@/components/ui/status-pill";
import { useTableControls, useUrlTab } from "@/lib/data/use-list-query";
import type { AccountNoteBody, ReconcileAccountBody } from "@/lib/api/schemas/closing";
import type { ClosingYear } from "@/lib/data/closing";
import type { BalanceAccount } from "@/lib/data/closing-accounts";
import { useFormat } from "@/lib/ui/use-format";
import { IconCheck, IconUndo } from "@/components/ui/icons";

export default function AccountsClient({
  year,
  accounts,
  canWork,
}: {
  year: ClosingYear;
  accounts: BalanceAccount[];
  canWork: boolean;
}) {
  const t = useTranslations("closing");
  const tAcc = useTranslations("closing.accounts");
  const { dateTime } = useFormat();
  // As the checklist: whoever does the work opens on what is left. The checklist links to a tab.
  const defaultTab = canWork ? "open" : "all";
  const tab = useSearchParams().get("tab") ?? defaultTab;
  const controls = useUrlTab(useTableControls({ tab }), defaultTab);

  const tabs: ClientTabFilter<BalanceAccount> = [
    {
      value: "open",
      label: tAcc("tab.open"),
      predicate: (a) => a.state === "open",
      waitingOn: canWork || undefined,
    },
    {
      value: "changed",
      label: tAcc("tab.changed"),
      predicate: (a) => a.state === "changed",
      waitingOn: canWork || undefined,
    },
    { value: "done", label: tAcc("tab.done"), predicate: (a) => a.state === "done" },
    { value: "all", label: tAcc("tab.all") },
  ];

  const columns: Column<BalanceAccount>[] = [
    {
      key: "account",
      header: tAcc("col.account"),
      mobile: "title",
      searchable: true,
      value: (a) => `${a.account} ${a.name}`,
      cell: (a) => (
        <span className="break-words">
          {a.account} - {a.name}
        </span>
      ),
    },
    {
      key: "opening",
      header: tAcc("col.opening"),
      align: "right",
      mobile: "meta",
      className: "whitespace-nowrap",
      cell: (a) => <Amount value={a.opening} />,
    },
    {
      key: "closing",
      header: tAcc("col.closing"),
      align: "right",
      mobile: "trailing",
      className: "whitespace-nowrap",
      cell: (a) => <Amount value={a.closing} />,
    },
    {
      key: "status",
      header: tAcc("col.status"),
      mobile: "status",
      cell: (a) =>
        a.reconciled ? (
          <Tag
            tone={a.state === "changed" ? "warning" : "success"}
            title={tAcc("by", {
              name: a.reconciled.by ?? tAcc("someone"),
              when: dateTime(a.reconciled.at),
            })}
          >
            {a.state === "changed" ? tAcc("changed") : tAcc("reconciled")}
          </Tag>
        ) : (
          <Tag tone="neutral">{tAcc("notReconciled")}</Tag>
        ),
    },
  ];

  return (
    <PageShell title={t("yearTitle", { year: year.year })}>
      <Card>
        <ClientDataTable
          columns={columns}
          rows={accounts}
          controls={controls}
          tabs={tabs}
          searchPlaceholder={tAcc("search")}
          rowKey={(a) => a.account}
          expansion={(a) => <AccountPanel yearId={year.id} account={a} canWork={canWork} />}
          empty={
            accounts.length === 0
              ? tAcc("empty")
              : tab === "open"
                ? tAcc("noneOpen")
                : tab === "changed"
                  ? tAcc("noneChanged")
                  : tAcc("noneDone")
          }
        />
      </Card>
    </PageShell>
  );
}

function AccountPanel({
  yearId,
  account,
  canWork,
}: {
  yearId: number;
  account: BalanceAccount;
  canWork: boolean;
}) {
  const t = useTranslations("closing.accounts");
  const { dateTime } = useFormat();
  const { pending, mutate } = useMutation();
  const was = account.state === "changed" ? (account.reconciled?.balance ?? null) : null;
  const changed = was !== null && (
    <Notice tone="warning">
      <p className="font-medium">{t("changed")}</p>
      <p className="flex flex-wrap gap-x-4">
        <span>
          {t("balanceThen")} <Amount value={was} />
        </span>
        <span>
          {t("balanceNow")} <Amount value={account.closing} />
        </span>
      </p>
    </Notice>
  );
  const [note, setNote] = useState(account.reconciled?.note ?? "");
  const [standing, setStanding] = useState(account.accountNote);
  const url = `/api/closing/${yearId}/accounts/${account.account}`;

  const mark = () => {
    const body: ReconcileAccountBody = { note, balance: account.closing };
    return mutate(url, { method: "PUT", key: "mark", body, error: t("saveFailed") });
  };
  const unmark = () => mutate(url, { method: "DELETE", key: "unmark", error: t("saveFailed") });
  const saveStanding = () => {
    if (standing.trim() === account.accountNote) return;
    const body: AccountNoteBody = { body: standing };
    return mutate(`/api/closing/accounts/${account.account}/note`, {
      method: "PUT",
      key: "standing",
      body,
      error: t("saveFailed"),
    });
  };

  if (!canWork) {
    return (
      <div className="flex flex-col gap-3 px-inset py-3 text-sm">
        {changed}
        {account.reconciled && (
          <p className="text-muted">
            {t("by", {
              name: account.reconciled.by ?? t("someone"),
              when: dateTime(account.reconciled.at),
            })}
          </p>
        )}
        {account.reconciled?.note && (
          <p className="whitespace-pre-wrap">{account.reconciled.note}</p>
        )}
        {account.accountNote && (
          <div>
            <p className="text-xs font-medium text-muted">{t("accountNote")}</p>
            <p className="whitespace-pre-wrap">{account.accountNote}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 px-inset py-3 text-sm">
      {changed}
      <Field label={t("accountNote")} hint={t("accountNoteHint")}>
        <Textarea
          value={standing}
          onChange={(e) => setStanding(e.target.value)}
          onBlur={saveStanding}
          aria-busy={pending === "standing" || undefined}
        />
      </Field>
      <Field label={t("note")} hint={t("noteHint")}>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" loading={pending === "mark"} onClick={mark}>
          <IconCheck className="size-4" />
          {account.reconciled ? t("markAgain") : t("mark")}
        </Button>
        {account.reconciled && (
          <>
            <Button
              iconOnly={t("unmark")}
              size="sm"
              variant="secondary"
              loading={pending === "unmark"}
              onClick={unmark}
            >
              <IconUndo className="size-4" />
            </Button>
            <span className="text-xs text-muted">
              {t("by", {
                name: account.reconciled.by ?? t("someone"),
                when: dateTime(account.reconciled.at),
              })}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
