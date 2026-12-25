import { redirect } from "next/navigation";
import { requirePage } from "@/lib/server/current-user";
import { oreToSEK } from "@/lib/domain/money";
import { canSeeInvoices } from "@/lib/domain/permissions";
import { getInvoice } from "@/lib/data/supplier-invoices";
import { readInvoiceScan } from "@/lib/server/invoice-documents";
import { loadWorkspace } from "../../load";
import { InvoiceMissing } from "../record-client";
import { InvoiceAllocateClient, type AllocateFromScan } from "./allocate-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("allocateInvoice");

export default async function InvoiceAllocatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requirePage(canSeeInvoices);
  const found = await getInvoice(id, user);
  if (!found) return <InvoiceMissing />;
  if (!found.can.canAllocate) redirect(`/invoices/${id}`);

  const reading = await readInvoiceScan(id);
  const data = await loadWorkspace(id, user, reading);
  if (!data) return <InvoiceMissing />;
  const { invoice } = data;

  // What the invoice has, else what the scan read, for the unit to confirm or correct. Once triage has settled the
  // facts they are shown, not asked, so what it left empty stays empty rather than being filled in unseen.
  const settled = invoice.amount != null && Boolean(invoice.dueDate);
  const scanned = settled ? {} : reading.fields;
  const defaults = {
    amount: invoice.amount ?? (scanned.amount == null ? null : oreToSEK(scanned.amount)),
    rounding: invoice.rounding ?? (scanned.rounding == null ? null : oreToSEK(scanned.rounding)),
    dueDate: invoice.dueDate || scanned.dueDate || "",
    description: invoice.description ?? "",
    invoiceDate: invoice.invoiceDate || scanned.invoiceDate || "",
    invoiceNumber: invoice.invoiceNumber ?? scanned.invoiceNumber ?? "",
    ourReference: invoice.ourReference ?? scanned.ourReference ?? "",
    yourReference: invoice.yourReference ?? scanned.yourReference ?? "",
  };
  const fromScan: AllocateFromScan = {
    amount: invoice.amount == null && scanned.amount != null,
    rounding: invoice.rounding == null && scanned.rounding != null,
    dueDate: !invoice.dueDate && Boolean(scanned.dueDate),
    invoiceDate: !invoice.invoiceDate && Boolean(scanned.invoiceDate),
    invoiceNumber: invoice.invoiceNumber == null && Boolean(scanned.invoiceNumber),
    ourReference: invoice.ourReference == null && Boolean(scanned.ourReference),
    yourReference: invoice.yourReference == null && Boolean(scanned.yourReference),
  };
  return <InvoiceAllocateClient data={data} defaults={defaults} fromScan={fromScan} />;
}
