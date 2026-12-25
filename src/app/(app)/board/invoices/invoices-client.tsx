"use client";

// Notor: one row per person, what they owe and have been invoiced. Their invoices are on their page, and
// so is invoicing, one at a time. A row opens that person's tab.
import { useTranslations } from "next-intl";

import { PageShell } from "@/components/page-shell";
import { Amount } from "@/components/ui/amount";
import { UserAvatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { ClientDataTable } from "@/components/ui/client-data-table";
import type { Column } from "@/components/ui/data-table";
import { Tag } from "@/components/ui/status-pill";
import type { BoardMemberDto } from "@/lib/data/board";
import { useTableControls } from "@/lib/data/use-list-query";
import { oreToSEK } from "@/lib/domain/money";

export default function InvoicesClient({
  members,
}: {
  /** Everybody with a tab, or a past one. */
  members: BoardMemberDto[];
}) {
  const t = useTranslations("board");
  // Who owes the most first.
  const controls = useTableControls({ sortKey: "owed", sortDir: "desc" });
  const owed = members.reduce((sum, m) => sum + m.uninvoicedOre, 0);

  const columns: Column<BoardMemberDto>[] = [
    {
      key: "member",
      header: t("members.col.member"),
      value: (m) => m.name,
      sortable: true,
      searchable: true,
      mobile: "title",
      cell: (m) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <UserAvatar userId={m.id} name={m.name} size="sm" />
          <span className="truncate font-medium">{m.name}</span>
        </span>
      ),
      mobileCell: (m) => m.name,
    },
    {
      key: "status",
      header: t("members.col.status"),
      value: (m) => (m.onBoard ? 0 : 1),
      mobile: "status",
      cell: (m) => (m.onBoard ? null : <Tag tone="warning">{t("members.left")}</Tag>),
    },
    {
      key: "count",
      header: t("members.col.count"),
      align: "right",
      className: "tabular-nums",
      value: (m) => m.uninvoicedCount,
      sortable: true,
      mobile: "meta",
      cell: (m) => t("members.count", { count: m.uninvoicedCount }),
    },
    {
      key: "owed",
      header: t("members.col.owed"),
      align: "right",
      value: (m) => m.uninvoicedOre,
      sortable: true,
      mobile: "trailing",
      cell: (m) => (
        <Amount
          value={oreToSEK(m.uninvoicedOre)}
          className={m.uninvoicedOre === 0 ? "font-normal text-muted" : undefined}
        />
      ),
    },
    {
      key: "invoiced",
      header: t("members.col.invoiced"),
      align: "right",
      value: (m) => m.invoicedOre,
      sortable: true,
      mobile: "hide",
      cell: (m) => <Amount value={oreToSEK(m.invoicedOre)} className="font-normal text-muted" />,
    },
  ];

  return (
    <PageShell title={t("invoices.title")} width="content">
      <Card>
        <ClientDataTable
          columns={columns}
          rows={members}
          controls={controls}
          rowKey={(m) => m.id}
          rowHref={(m) => `/board/invoices/${m.id}`}
          searchPlaceholder={t("members.search")}
          summary={
            <>
              <span className="text-muted">{t("members.total")}</span>
              <Amount value={oreToSEK(owed)} />
            </>
          }
          empty={t("members.none")}
        />
      </Card>
    </PageShell>
  );
}
