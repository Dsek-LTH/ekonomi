import { notFound, redirect } from "next/navigation";

import { getActiveAccounts } from "@/lib/data/accounts";
import {
  getBoardEvents,
  getBoardMembers,
  getBoardWithdrawals,
  getClosedTabs,
} from "@/lib/data/board";
import { getActiveCostCenters } from "@/lib/data/cost-centers";
import { canBookkeep, canViewBookkeeping, hasBoardTab } from "@/lib/domain/permissions";
import { requireUser } from "@/lib/server/current-user";
import { previewBoardInvoices } from "@/lib/server/board-invoices";
import { getFiscalYear } from "@/lib/server/fiscal-year";
import { titled } from "@/lib/server/page-title";
import { fiscalYearLabel } from "@/lib/ui/fiscal-year";

import MemberClient from "./member-client";

export const generateMetadata = titled("boardInvoices");

// One person's tab: what is open, what has been invoiced and who did what. Read by the treasury and by the person.
// The treasurer invoices from here, one person at a time.
export default async function BoardMemberPage({
  params,
}: {
  params: Promise<{ memberId: string }>;
}) {
  const user = await requireUser();
  const { memberId } = await params;
  const treasury = canViewBookkeeping(user.capabilities);
  const own = memberId === user.id;
  // A member reads their own page and nobody else's.
  if (!treasury && !own) redirect("/dashboard");
  const year = await getFiscalYear();
  const manage = canBookkeep(user.capabilities);
  const [members, open, closed, events, invoices, accounts, costCenters] = await Promise.all([
    getBoardMembers({ past: true }),
    getBoardWithdrawals({ memberId, invoiced: false }),
    getClosedTabs(memberId),
    getBoardEvents(memberId),
    treasury && year ? previewBoardInvoices(year) : [],
    manage ? getActiveAccounts() : [],
    manage ? getActiveCostCenters() : [],
  ]);
  const member = members.find((m) => m.id === memberId);
  if (!member) notFound();
  const preview = invoices.find(
    (i) =>
      i.memberId === memberId && (i.lines.length > 0 || i.invoices.some((v) => !v.documentNumber)),
  );

  return (
    <MemberClient
      member={member}
      open={open}
      closed={closed}
      events={events}
      preview={preview ?? null}
      yearLabel={year ? fiscalYearLabel(year) : null}
      canManage={manage}
      own={own}
      // Up is the list for the treasury and Logga for a member. Somebody who has left has neither.
      back={treasury ? "/board/invoices" : hasBoardTab(user.capabilities) ? "/board" : undefined}
      resend={{
        accountOptions: accounts.map((a) => ({
          value: a.number,
          label: `${a.number} - ${a.name}`,
          short: a.number,
        })),
        costCenterOptions: costCenters.map((c) => ({
          value: c.id,
          label: `${c.code} - ${c.name}`,
          short: c.code,
        })),
      }}
    />
  );
}
