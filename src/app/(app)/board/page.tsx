import { redirect } from "next/navigation";

import {
  getBoardMembers,
  getBoardProducts,
  getBoardWithdrawals,
  hasWithdrawals,
} from "@/lib/data/board";
import { today } from "@/lib/domain/date";
import { canBookkeep, canViewBookkeeping, hasBoardTab } from "@/lib/domain/permissions";
import { requireUser } from "@/lib/server/current-user";
import { titled } from "@/lib/server/page-title";

import WithdrawClient from "./withdraw-client";

export const generateMetadata = titled("board");

// Logga: what a board member takes from the café stock. The treasurer may log for anybody. What the reader owes is a
// link to their own page (./invoices/[memberId]). See docs/stock.md.
export default async function BoardPage() {
  const user = await requireUser();
  const member = hasBoardTab(user.capabilities);
  const manage = canBookkeep(user.capabilities);
  const ownTab = member || (await hasWithdrawals(user.id));
  if (!member && !manage) {
    if (canViewBookkeeping(user.capabilities)) redirect("/board/invoices");
    // Somebody who has left the board logs nothing, but still reads their own page.
    redirect(ownTab ? `/board/invoices/${user.id}` : "/dashboard");
  }

  const [products, members, logged, open] = await Promise.all([
    getBoardProducts(),
    manage ? getBoardMembers() : [],
    manage ? getBoardWithdrawals({ loggedById: user.id, fresh: true }) : [],
    ownTab ? getBoardWithdrawals({ memberId: user.id, invoiced: false }) : [],
  ]);

  return (
    <WithdrawClient
      products={products}
      members={manage ? members : null}
      self={member ? user.id : null}
      // Written down today on somebody else's tab, to take back a slip. The reader's own are on their page.
      loggedForOthers={logged.filter((w) => w.memberId !== user.id)}
      tab={
        ownTab
          ? {
              href: `/board/invoices/${user.id}`,
              owedOre: open.reduce((sum, w) => sum + w.amountOre, 0),
            }
          : null
      }
      today={today()}
    />
  );
}
