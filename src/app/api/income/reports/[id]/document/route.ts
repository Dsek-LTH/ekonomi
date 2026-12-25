// Serve the intäktsräkning for a report. Booked: streamed from storage (browser <- Next <- MinIO,
// as receipts) and never re-made. Draft: rendered on the way past and stored by nobody.

import { fail, gate } from "@/lib/api/guard";
import { serveStored } from "@/lib/api/serve-stored";
import { canViewBookkeeping } from "@/lib/domain/permissions";
import { renderIncomeDocument, type DocumentFailure } from "@/lib/income/document";
import { loadUser } from "@/lib/server/current-user";
import { prisma } from "@/lib/server/db";

/** One mapping from "why there is no document" to an HTTP answer. */
function documentFailure(failure: DocumentFailure) {
  switch (failure.reason) {
    case "reportNotFound":
      return fail(404, "income.reportNotFound");
    case "legacyReport":
      // Stored then, so reaching here means the stored copy is gone.
      return fail(404, "income.documentMissing");
    case "renderFailed":
      return fail(502, "income.renderFailed", { values: { detail: failure.detail } });
    case "storeFailed":
      return fail(502, "income.storeFailed");
  }
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  // Bookkeeping's business, the same gate as the pages that link here.
  const g = await gate(canViewBookkeeping, "auth.denied");
  if (!g.ok) return g.res;

  const report = await prisma.incomeReport.findUnique({
    where: { id },
    select: { id: true, status: true, documentKey: true, documentFilename: true },
  });
  if (!report) return fail(404, "income.reportNotFound");

  // ── Booked: the stored bytes, and only those ──

  // A draft may have one too, from a booking that failed. It is out of date once a line changes.
  if (report.documentKey && report.status !== "DRAFT") {
    return serveStored(report.documentKey, report.documentFilename ?? "intaktsrakning.pdf", {
      log: `[income] ${id}`,
      missing: "income.documentMissing",
      unavailable: "income.storageUnavailable",
    });
  }

  // ── Draft: rendered for this look ──

  const user = await loadUser(g.actor.id);
  if (!user) return fail(401, "auth.signedOut");

  const rendered = await renderIncomeDocument(id, {
    name: user.name,
    studentId: user.studentId,
  });
  if (!rendered.ok) return documentFailure(rendered);

  return new Response(new Uint8Array(rendered.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      // Kept by the browser a few minutes; private and short since a draft is unbooked takings.
      "Cache-Control": "private, max-age=300",
      "Content-Disposition": `inline; filename="${encodeURIComponent(rendered.filename)}"`,
    },
  });
}
