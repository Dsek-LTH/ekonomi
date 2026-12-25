// Resolve an income day's export that ended without an answer, as an utlägg's (api/expenses/[id]/export/resolve): a
// person has looked in Fortnox and says whether the voucher is there. EXPORT_UNDO. Conditional on the very lock that
// was looked into, so a second simultaneous resolve is a 409.
import { NextResponse } from "next/server";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { ResolveExport } from "@/lib/api/schemas/expense";
import { applied, commit } from "@/lib/api/stale-write";
import { exportLock } from "@/lib/domain/export-claim";
import { canUnexport } from "@/lib/domain/permissions";
import { recordExport } from "@/lib/fortnox/export";
import { sameLock } from "@/lib/income/export-claim";
import { prisma } from "@/lib/server/db";
import { CLEARED } from "@/lib/server/export-claim";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate(canUnexport, "expense.noExportResolveAccess");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, ResolveExport);
  if (!parsed.ok) return parsed.res;
  const body = parsed.data;

  const report = await prisma.incomeReport.findUnique({
    where: { id },
    select: {
      id: true,
      exportClaimState: true,
      exportClaimedAt: true,
      exportClaimedBy: { select: { name: true } },
      verification: { select: { id: true } },
    },
  });
  if (!report) return fail(404, "income.reportNotFound");

  // Only an uncertain one. An export still in flight may yet answer.
  const lock = exportLock(report.exportClaimState, report.exportClaimedAt, Date.now());
  if (lock === "exporting") {
    return fail(409, "income.exportInProgress", {
      values: { name: report.exportClaimedBy?.name ?? "-" },
    });
  }
  if (lock === "free") return fail(409, "income.nothingToResolve");

  const theLock = { ...sameLock(report), status: "BOOKED" as const };

  if (body.outcome === "none") {
    const released = await commit(async () =>
      applied(
        await prisma.incomeReport.updateMany({ where: theLock, data: CLEARED }),
        "income.changedMeanwhile",
      ),
    );
    if (released instanceof NextResponse) return released;
    // An income day has no history of its own, so the reason is kept in the log.
    console.warn(`[income] ${id}: export lock released by ${g.actor.id}: ${body.comment}`);
    return NextResponse.json({ id, status: "BOOKED" });
  }

  // Only a BOOKED day has an export lock to resolve.
  const verification = report.verification;
  if (!verification) throw new Error(`Income report ${id} is BOOKED but has no verification`);

  const recorded = await commit(() =>
    // Fortnox's financial-year id is not on a voucher, so it is left unknown.
    recordExport(
      verification.id,
      { series: body.series, number: body.number, year: null },
      async (tx) =>
        applied(
          await tx.incomeReport.updateMany({
            where: theLock,
            data: { status: "EXPORTED", ...CLEARED },
          }),
          "income.changedMeanwhile",
        ),
    ),
  );
  if (recorded instanceof NextResponse) return recorded;
  return NextResponse.json({ id, status: "EXPORTED", label: `${body.series}-${body.number}` });
}
