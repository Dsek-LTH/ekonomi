"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { IconInvoice } from "@/components/ui/icons";
import { Tag } from "@/components/ui/status-pill";
import type {
  BoardEventDto,
  BoardMemberDto,
  BoardWithdrawalDto,
  ClosedTabDto,
} from "@/lib/data/board";
import type { BoardInvoicePreview } from "@/lib/server/board-invoices";

import { OpenTab, TabHistory } from "../../tab-view";
import type { ResendOptions } from "../../resend-dialog";
import { InvoiceDialog } from "../invoice-dialog";

export default function MemberClient({
  member,
  open,
  closed,
  events,
  preview,
  yearLabel,
  canManage,
  own,
  back,
  resend,
}: {
  member: BoardMemberDto;
  open: BoardWithdrawalDto[];
  closed: ClosedTabDto[];
  events: BoardEventDto[];
  /** What invoicing this person now would make, for the picked year. Null when there is nothing to invoice. */
  preview: BoardInvoicePreview | null;
  yearLabel: string | null;
  /** The treasurer: may take back anything open, and invoice. */
  canManage: boolean;
  /** The reader's own page. They take their own back the day it was written down. */
  own: boolean;
  back?: string;
  /** The accounts and cost centres an invoice can be sent again with. */
  resend: ResendOptions;
}) {
  const t = useTranslations("board");
  const [invoicing, setInvoicing] = useState(false);

  return (
    <PageShell
      title={member.name}
      subtitle={member.onBoard ? undefined : <Tag tone="warning">{t("members.left")}</Tag>}
      back={back}
      width="content"
    >
      <div className="space-y-5">
        <OpenTab
          open={open}
          mayRemove={(w) => canManage || (own && w.fresh)}
          empty={own ? t("history.nothingOpen") : t("invoices.nothingOpen")}
          action={
            canManage &&
            preview &&
            yearLabel && (
              <Button size="sm" onClick={() => setInvoicing(true)}>
                <IconInvoice className="size-4" />
                {t("invoice.now")}
              </Button>
            )
          }
        />
        <TabHistory closed={closed} events={events} resend={canManage ? resend : undefined} />
      </div>

      {invoicing && preview && yearLabel && (
        <InvoiceDialog year={yearLabel} member={preview} onClose={() => setInvoicing(false)} />
      )}
    </PageShell>
  );
}
