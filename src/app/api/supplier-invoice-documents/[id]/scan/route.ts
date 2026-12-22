// POST /api/supplier-invoice-documents/[id]/scan: read a document in the Inkorg as triage makes an invoice of it
// (/invoices/new), not as it arrives. Answers in lines of JSON while it reads: each step as it is taken
// (lib/receipt-read-steps.ts), so the form shows where the reading is, then {"result": <the Inkorg row, read>}. What
// a step tells is counts and sizes, never what the document says. Read anew every time, as the utlägg form reads its
// receipt: what was kept before is replaced.
import { prisma } from "@/lib/server/db";
import { canTriageInvoices } from "@/lib/domain/permissions";
import { fail, gate } from "@/lib/api/guard";
import { scanDocumentNow } from "@/lib/server/invoice-documents";
import { getInboxDocument } from "@/lib/data/invoice-inbox";
import type { ReadStep } from "@/lib/receipt-read-steps";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate(canTriageInvoices);
  if (!g.ok) return g.res;

  const doc = await prisma.supplierInvoiceDocument.findFirst({
    where: { id, invoiceId: null },
    select: { id: true, objectKey: true, mimeType: true, scan: true, scannedAt: true },
  });
  if (!doc) return fail(404, "supplierInvoice.documentNotFound");

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (body: unknown) =>
        controller.enqueue(encoder.encode(`${JSON.stringify(body)}\n`));
      const step = (s: ReadStep) => send(s);
      try {
        const { kept } = await scanDocumentNow(doc, step, { fresh: true });
        if (kept) step({ step: "kept" });
        const row = await getInboxDocument(g.actor, id);
        if (row?.scan)
          step({
            step: "supplierFound",
            name: row.supplier,
            known: row.supplierNumber !== null,
          });
        step({ step: "done" });
        send({ result: row });
      } catch (e) {
        console.warn(
          `[supplier-invoices] scan of ${id} failed: ${e instanceof Error ? e.name : "unknown"}`,
        );
        send({ error: "failed" });
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
