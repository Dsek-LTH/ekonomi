import { requirePage } from "@/lib/server/current-user";
import { canBookkeep, canTriageInvoices } from "@/lib/domain/permissions";
import { getInboxDocuments } from "@/lib/data/invoice-inbox";
import { attestReachOf, getInvoiceAssignees, invoiceViewerOf } from "@/lib/data/supplier-invoices";
import { getActiveCostCenters } from "@/lib/data/cost-centers";
import { getAssignableResultUnits } from "@/lib/data/supplier-invoices";
import { titled } from "@/lib/server/page-title";
import { NewInvoiceClient } from "./new-client";

export const generateMetadata = titled("newInvoice");

/** Triage makes a levfaktura of documents in the Inkorg, as an utlägg is made of its receipts. `?document=` opens on one. */
export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ document?: string }>;
}) {
  const user = await requirePage(canTriageInvoices);
  const { document } = await searchParams;
  const [documents, ctx, costCenters, assignees, units] = await Promise.all([
    getInboxDocuments(user),
    invoiceViewerOf(user),
    getActiveCostCenters(),
    getInvoiceAssignees(),
    getAssignableResultUnits(),
  ]);
  return (
    <NewInvoiceClient
      documents={documents}
      initialDocumentId={documents.some((d) => d.id === document) ? document! : null}
      costCenters={costCenters}
      reach={attestReachOf(ctx)}
      assignees={assignees}
      units={units}
      canPickSupplier={canBookkeep(user.capabilities)}
    />
  );
}
