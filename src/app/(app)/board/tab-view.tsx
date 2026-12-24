"use client";

// One person's tab in two cards: what is open now, with the sum and the way to invoice it, and the history under it
// (the invoices made, or who did what).
import { IconTrash, IconSend } from "@/components/ui/icons";
import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { LABEL } from "@/components/record-card";
import { useProgressRouter } from "@/components/shell/route-progress";
import { useMutation } from "@/components/shell/use-mutation";
import { Amount } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ClientDataTable } from "@/components/ui/client-data-table";
import type { Column } from "@/components/ui/data-table";
import { FilterTabs } from "@/components/ui/filter-tabs";
import { Tag } from "@/components/ui/status-pill";
import type { BoardEventDto, BoardWithdrawalDto, ClosedTabDto } from "@/lib/data/board";
import { useTableControls } from "@/lib/data/use-list-query";
import { formatOreKr } from "@/lib/ui/format";
import { useFormat } from "@/lib/ui/use-format";

import { ResendDialog, type ResendOptions } from "./resend-dialog";

export const kr = (ore: number) => formatOreKr(ore, { decimals: 2 });

/** Öre to the kronor `Amount` takes. */
export const kronor = (ore: number) => ore / 100;

/** Takes a withdrawal back, which also takes it out of the stock's log. */
export function useRemoveWithdrawal() {
  const t = useTranslations("board");
  const { pending, mutate } = useMutation();
  return {
    pending,
    run: (w: BoardWithdrawalDto) =>
      mutate(`/api/board/withdrawals/${w.id}`, {
        key: `remove:${w.id}`,
        method: "DELETE",
        error: t("removeFailed"),
        success: t("removed"),
      }),
  };
}

interface ProductLine {
  name: string;
  qty: number;
  amountOre: number;
  /** The last day it was taken. */
  last: string;
  rows: BoardWithdrawalDto[];
}

/** The open tab: one row per product, opening into each time it was taken (where one can be taken back). */
export function OpenTab({
  open,
  mayRemove,
  empty,
  action,
}: {
  /** What is not invoiced yet, newest first. */
  open: BoardWithdrawalDto[];
  mayRemove: (w: BoardWithdrawalDto) => boolean;
  /** Said when nothing is open. */
  empty: string;
  /** The tab's own action, beside the sum. */
  action?: React.ReactNode;
}) {
  const t = useTranslations("board.tab");
  const tb = useTranslations("board");
  const { date } = useFormat();
  const controls = useTableControls({ sortKey: "amount", sortDir: "desc" });
  const remove = useRemoveWithdrawal();
  const since = open.at(-1)?.date;

  const lines = [
    ...open
      .reduce((acc, w) => {
        const line = acc.get(w.productName) ?? {
          name: w.productName,
          qty: 0,
          amountOre: 0,
          last: w.date,
          rows: [],
        };
        line.qty += w.qty;
        line.amountOre += w.amountOre;
        line.rows.push(w);
        return acc.set(w.productName, line);
      }, new Map<string, ProductLine>())
      .values(),
  ];

  const columns: Column<ProductLine>[] = [
    {
      key: "product",
      header: t("col.product"),
      value: (l) => l.name,
      sortable: true,
      mobile: "title",
      cell: (l) => <span className="font-medium">{l.name}</span>,
    },
    {
      key: "qty",
      header: t("col.qty"),
      align: "right",
      className: "tabular-nums",
      value: (l) => l.qty,
      sortable: true,
      mobile: "meta",
      cell: (l) => t("units", { count: l.qty }),
    },
    {
      key: "last",
      header: t("col.last"),
      className: "tabular-nums whitespace-nowrap",
      value: (l) => l.last,
      sortable: true,
      mobile: "meta",
      cell: (l) => date(l.last),
    },
    {
      key: "amount",
      header: t("col.amount"),
      align: "right",
      value: (l) => l.amountOre,
      sortable: true,
      mobile: "trailing",
      cell: (l) => <Amount value={kronor(l.amountOre)} />,
    },
  ];

  return (
    <Card>
      {/* The sum and the action in the header and no summary, so the table draws no toolbar row. */}
      <CardHeader
        title={t("open")}
        subtitle={since && t("since", { date: date(since) })}
        action={
          <div className="ml-auto flex items-center gap-4">
            {since && (
              <Amount value={kronor(open.reduce((sum, w) => sum + w.amountOre, 0))} size="md" />
            )}
            {action}
          </div>
        }
      />
      <ClientDataTable
        columns={columns}
        rows={lines}
        controls={controls}
        rowKey={(l) => l.name}
        // Each time it was taken: the day, who wrote it down, and the way to take it back.
        expansion={(l) => (
          <ul className="divide-y divide-divider py-1 text-xs">
            {l.rows.map((w) => (
              <li key={w.id} className="flex min-h-8 items-center gap-3 py-1">
                <span className="w-24 shrink-0 tabular-nums">{date(w.date)}</span>
                <span className="w-12 shrink-0 tabular-nums">{t("units", { count: w.qty })}</span>
                <span className="min-w-0 flex-1 truncate text-muted">
                  {kr(w.unitPriceOre)}
                  {w.loggedBy && `, ${tb("loggedBy", { name: w.loggedBy })}`}
                </span>
                {mayRemove(w) && (
                  <Button
                    iconOnly={tb("remove")}
                    size="sm"
                    variant="ghost"
                    loading={remove.pending === `remove:${w.id}`}
                    onClick={() => remove.run(w)}
                  >
                    <IconTrash className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        empty={empty}
      />
    </Card>
  );
}

/** The history under the open tab, one card: the invoices made, or the log of who did what. Which one is in the address. */
export function TabHistory({
  closed,
  events,
  resend,
}: {
  closed: ClosedTabDto[];
  events: BoardEventDto[];
  /** For the treasurer, who may send an invoice that has not reached Fortnox again: what can be picked then. */
  resend?: ResendOptions;
}) {
  const t = useTranslations("board");
  const router = useProgressRouter();
  const pathname = usePathname();
  const view = useSearchParams().get("view") === "events" ? "events" : "invoices";
  return (
    <Card>
      <div className="px-inset pt-2">
        <FilterTabs
          options={[
            { value: "invoices", label: t("tab.closed") },
            { value: "events", label: t("events.title") },
          ]}
          value={view}
          onChange={(v) =>
            router.replace(v === "events" ? `${pathname}?view=events` : pathname, { scroll: false })
          }
          aria-label={t("tab.history")}
        />
      </div>
      {view === "events" ? (
        <TabLog events={events} />
      ) : (
        <ClosedTabs closed={closed} resend={resend} />
      )}
    </Card>
  );
}

/** The tab's log: who wrote down or took back what, and when. What somebody else did is marked. */
function TabLog({ events }: { events: BoardEventDto[] }) {
  const t = useTranslations("board.events");
  const { date, dateTime } = useFormat();
  const controls = useTableControls();

  const columns: Column<BoardEventDto>[] = [
    {
      key: "at",
      header: t("col.at"),
      className: "tabular-nums whitespace-nowrap",
      mobile: "meta",
      cell: (e) => <span className="text-muted">{dateTime(e.at)}</span>,
    },
    {
      key: "who",
      header: t("col.who"),
      mobile: "meta",
      cell: (e) => (e.own ? e.actorName : <Tag tone="blue">{e.actorName}</Tag>),
    },
    {
      key: "what",
      header: t("col.what"),
      mobile: "title",
      cell: (e) => (
        <span className={e.kind === "REMOVED" ? "text-danger" : undefined}>
          {t(`kind.${e.kind}`, { count: e.qty, product: e.productName })}
        </span>
      ),
    },
    {
      key: "taken",
      header: t("col.taken"),
      className: "tabular-nums whitespace-nowrap",
      mobile: "hide",
      cell: (e) => <span className="text-muted">{date(e.takenOn)}</span>,
    },
    {
      key: "amount",
      header: t("col.amount"),
      align: "right",
      mobile: "trailing",
      cell: (e) => <Amount value={kronor(e.amountOre)} className="font-normal" />,
    },
  ];

  return (
    <ClientDataTable
      columns={columns}
      rows={events}
      controls={controls}
      rowKey={(e) => e.id}
      empty={t("none")}
      quietWhenShort
    />
  );
}

/** The tabs already invoiced, newest first, each opening into its lines. */
function ClosedTabs({ closed, resend }: { closed: ClosedTabDto[]; resend?: ResendOptions }) {
  const t = useTranslations("board.tab");
  const { date } = useFormat();
  const [resending, setResending] = useState<ClosedTabDto | null>(null);
  const controls = useTableControls({ sortKey: "date", sortDir: "desc" });

  const columns: Column<ClosedTabDto>[] = [
    {
      key: "date",
      header: t("col.date"),
      className: "tabular-nums whitespace-nowrap",
      value: (c) => c.invoiceDate,
      sortable: true,
      mobile: "title",
      cell: (c) => date(c.invoiceDate),
    },
    {
      key: "invoice",
      header: t("col.invoice"),
      className: "tabular-nums whitespace-nowrap",
      value: (c) => c.documentNumber ?? "",
      sortable: true,
      mobile: "meta",
      cell: (c) => c.documentNumber ?? <span className="text-muted">-</span>,
    },
    {
      key: "lines",
      header: t("col.lines"),
      align: "right",
      className: "tabular-nums",
      value: (c) => c.lines.length,
      mobile: "meta",
      cell: (c) => t("lines", { count: c.lines.length }),
    },
    {
      key: "status",
      header: t("col.status"),
      value: (c) => (c.documentNumber ? 1 : 0),
      sortable: true,
      mobile: "status",
      cell: (c) =>
        c.documentNumber ? (
          <Tag tone="success">{t("inFortnox")}</Tag>
        ) : (
          <Tag tone="warning">{t("unconfirmed")}</Tag>
        ),
    },
    {
      key: "amount",
      header: t("col.amount"),
      align: "right",
      value: (c) => c.totalOre,
      sortable: true,
      mobile: "trailing",
      cell: (c) => <Amount value={kronor(c.totalOre)} />,
    },
    ...(resend
      ? [
          {
            key: "actions",
            header: "",
            align: "right",
            mobile: "actions",
            cell: (c) =>
              !c.documentNumber && (
                <Button
                  iconOnly={t("resend")}
                  size="sm"
                  variant="secondary"
                  onClick={(e) => {
                    e.stopPropagation();
                    setResending(c);
                  }}
                >
                  <IconSend className="size-4" />
                </Button>
              ),
          } satisfies Column<ClosedTabDto>,
        ]
      : []),
  ];

  return (
    <>
      <ClientDataTable
        columns={columns}
        rows={closed}
        controls={controls}
        rowKey={(c) => c.id}
        empty={t("noneClosed")}
        quietWhenShort
        expansion={(c) => (
          <ul className="divide-y divide-divider py-1 text-xs">
            {c.lines.map((l, i) => (
              <li key={i} className="flex items-baseline gap-3 py-1.5">
                <span className="min-w-0 flex-1 truncate">{l.description}</span>
                <span className="w-12 tabular-nums">{t("units", { count: l.qty })}</span>
                <span className={`w-20 text-right tabular-nums ${LABEL}`}>
                  {kr(l.unitPriceOre)}
                </span>
                <span className="w-24 text-right font-medium tabular-nums">{kr(l.amountOre)}</span>
              </li>
            ))}
          </ul>
        )}
      />
      {resending && resend && (
        <ResendDialog invoice={resending} options={resend} onClose={() => setResending(null)} />
      )}
    </>
  );
}
