import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/current-user";
import { canSeeInvoiceInbox, getInboxDocuments } from "@/lib/data/invoice-inbox";
import { getInboxHealth } from "@/lib/data/supplier-invoices";
import { canAccessSettings, canTriageInvoices } from "@/lib/domain/permissions";
import { InkorgClient } from "./inkorg-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("invoiceInbox");

export default async function InvoiceInboxPage({
  searchParams,
}: {
  searchParams: Promise<{ document?: string }>;
}) {
  const user = await requireUser();
  if (!canSeeInvoiceInbox(user)) redirect("/dashboard");
  const triage = canTriageInvoices(user.capabilities);
  const [documents, health] = await Promise.all([
    getInboxDocuments(user),
    triage ? getInboxHealth() : null,
  ]);
  return (
    <InkorgClient
      documents={documents}
      // A row's link, opened in a new tab, opens on its document.
      initialId={(await searchParams).document ?? null}
      health={health}
      triage={triage}
      canConnectMailbox={canAccessSettings(user.capabilities)}
    />
  );
}
