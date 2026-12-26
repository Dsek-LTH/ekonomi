// GET /api/supplier-invoice-documents/[id]/rows: the invoice's rows as kept when it was scanned, for its fördelning to
// list without reading the document again. `rows` is null when none are kept (scanned before rows were, or never):
// the page then has the file read (components/receipt/use-receipt-rows.ts).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail, gate } from "@/lib/api/guard";
import { loadInboxDocumentFor, loadInvoiceFor } from "@/lib/api/supplier-invoice-access";
import { keptRows } from "@/lib/server/invoice-documents";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;

  const doc = await prisma.supplierInvoiceDocument.findUnique({
    where: { id },
    select: { invoiceId: true, scan: true },
  });
  const access =
    doc &&
    (doc.invoiceId === null
      ? await loadInboxDocumentFor(g.actor, id)
      : await loadInvoiceFor(g.actor, doc.invoiceId));
  if (!access?.ok) return fail(404, "supplierInvoice.documentNotFound");
  return NextResponse.json(
    { rows: keptRows(doc!.scan) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
