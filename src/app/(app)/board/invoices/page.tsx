import { getBoardMembers } from "@/lib/data/board";
import { canViewBookkeeping } from "@/lib/domain/permissions";
import { requirePage } from "@/lib/server/current-user";
import { titled } from "@/lib/server/page-title";

import InvoicesClient from "./invoices-client";

export const generateMetadata = titled("boardInvoices");

// Notor: one row per person with a tab or a past one. Their invoices are on their page, and made there one at a time.
export default async function BoardInvoicesPage() {
  await requirePage(canViewBookkeeping);
  return <InvoicesClient members={await getBoardMembers({ past: true })} />;
}
