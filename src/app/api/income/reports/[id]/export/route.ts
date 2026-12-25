// Push a booked income voucher to Fortnox: create the verifikation, attach the intäktsräkning, record
// the number, then flip to EXPORTED. Same shape and call order as api/expenses/[id]/export (a voucher
// cannot be deleted through the API, so the fragile half goes first). Written with the bookkeeper's
// OWN Fortnox login so Fortnox stamps their name. Under the same lock as an utlägg (lib/income/export-claim.ts).

import { NextResponse } from "next/server";

import { fail, gate, type Actor } from "@/lib/api/guard";
import { applied } from "@/lib/api/stale-write";
import { canBookkeep, canReviewOwnBooking } from "@/lib/domain/permissions";
import { reviewBlocker } from "@/lib/domain/review";
import {
  createVoucher,
  getConnection,
  refusedByFortnox,
  uploadInboxFile,
  FortnoxError,
} from "@/lib/fortnox";
import { attachBestEffort, recordExport, userToken, VOUCHER_INCLUDE } from "@/lib/fortnox/export";
import { voucherRows } from "@/lib/fortnox/rows";
import { fortnoxIncomeVouchers } from "@/lib/income/duplicate";
import {
  claimIncomeExport,
  markIncomeSent,
  markIncomeUncertain,
  releaseIncomeExport,
  type IncomeClaim,
} from "@/lib/income/export-claim";
import { isLegacyReport } from "@/lib/income/legacy";
import { incomeVoucherSeries } from "@/lib/income/voucher";
import { prisma } from "@/lib/server/db";
import { loadBookkeepingSettings } from "@/lib/server/bookkeeping-settings";
import { CLEARED } from "@/lib/server/export-claim";
import { getObjectBuffer } from "@/lib/server/storage";
import { isoDay } from "@/lib/domain/date";

const load = (id: string) =>
  prisma.incomeReport.findUnique({
    where: { id },
    include: { verification: VOUCHER_INCLUDE, exportClaimedBy: { select: { name: true } } },
  });
type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const g = await gate(canBookkeep, "auth.bookkeeperExport");
  if (!g.ok) return g.res;

  const report = await load(id);
  if (!report) return fail(404, "income.reportNotFound");

  if (report.status !== "BOOKED") {
    return fail(409, "income.exportOnlyBooked", {
      values: { status: { key: `income.status.${report.status}` } },
    });
  }
  const verification = report.verification;
  if (!verification) return fail(409, "income.noVoucherToExport");

  // Granskning (lib/domain/review.ts): whoever konterade or hand-wrote the kontering does not bokföra, unless exempt.
  const own = reviewBlocker({
    exempt: canReviewOwnBooking(g.actor.capabilities),
    viewerId: g.actor.id,
    bookedBy: [report.reviewedById, verification.createdById, report.manualVoucherById].filter(
      (x): x is string => Boolean(x),
    ),
  });
  if (own) return fail(409, "income.ownBooking");

  const taken = await claimIncomeExport(report, g.actor.id);
  if (!taken.ok) return taken.res;
  const { claim } = taken;

  // Until the voucher request has gone, every way out releases the lock. After it, only certainty does.
  const sent = { value: false };
  try {
    const res = await exportHolding(report, verification, g.actor, claim, sent);
    if (!res.ok && !sent.value) await releaseIncomeExport(claim);
    return res;
  } catch (e) {
    await (sent.value ? markIncomeUncertain(claim) : releaseIncomeExport(claim));
    throw e;
  }
}

async function exportHolding(
  report: Loaded,
  verification: NonNullable<Loaded["verification"]>,
  actor: Actor,
  claim: IncomeClaim,
  sent: { value: boolean },
): Promise<NextResponse> {
  const { id } = report;
  const conn = await getConnection();
  if (!conn) return fail(409, "fortnox.notConnectedBookkeeping");

  // The series takings are filed under; the duplicate check reads the same one.
  const settings = await loadBookkeepingSettings();
  const series = incomeVoucherSeries(settings);
  if (!series) return fail(409, "settings.incomeSeriesUnset");

  // Last gate before anything is written: runs against the day as it is now (not as at import), before
  // the file upload so a refusal leaves nothing behind. A whole day is refused if any voucher already
  // books some of its money in this source (pre-per-day days match only their own text).
  const voucherDate = isoDay(verification.date);
  const existing = await fortnoxIncomeVouchers(voucherDate, voucherDate);
  // It says whether it could look. Not knowing is not the same as nothing there.
  if (!existing.checked) return fail(502, "income.duplicateCheckFailed");
  const duplicate = isLegacyReport(report)
    ? existing.exact(voucherDate, verification.description)
    : existing.forDay(voucherDate, report.source);
  if (duplicate) {
    return fail(409, "income.alreadyInFortnox", { values: { voucher: duplicate } });
  }

  const rows = voucherRows(verification.lines);

  const auth = await userToken(actor.id);
  if (!auth.ok) return auth.res;
  const token = auth.token;

  // The intäktsräkning goes up first. A report always has one (booking required it).
  let fileId: string | null = null;
  if (report.documentKey) {
    let step = "readDocument";
    try {
      const { bytes } = await getObjectBuffer(report.documentKey);
      step = "uploadDocument";
      fileId = await uploadInboxFile(
        token,
        bytes,
        report.documentFilename ?? "intaktsrakning.pdf",
        "application/pdf",
      );
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      console.error(`[fortnox] income ${id}: step ${step} failed`, e);
      return fail(
        e instanceof FortnoxError ? (e.status ?? 502) : 502,
        "income.documentStepFailed",
        {
          values: { step: { key: `errors.income.exportStep.${step}` }, detail },
        },
      );
    }
  }

  // The point of no return, committed before the request goes. A lock no longer ours means somebody else is exporting.
  if (!(await markIncomeSent(claim))) return fail(409, "income.changedMeanwhile");
  sent.value = true;

  let created;
  try {
    created = await createVoucher(token, {
      series,
      date: isoDay(verification.date),
      description: verification.description,
      rows,
    });
  } catch (e) {
    // A refusal with a reason (4xx) made no voucher. Anything else may have made one, so the lock stays.
    if (refusedByFortnox(e)) {
      await releaseIncomeExport(claim);
      return fail(e.status, e.message);
    }
    console.error(`[fortnox] income ${id}: voucher request ended without a clear answer`, e);
    await markIncomeUncertain(claim);
    return fail(502, "income.exportUncertain", { values: { name: actor.name } });
  }

  const label = `${created.series}-${created.number}`;
  try {
    await recordExport(verification.id, created, async (tx) =>
      applied(
        await tx.incomeReport.updateMany({
          where: { id, status: "BOOKED", exportClaimedAt: claim.token },
          data: { status: "EXPORTED", ...CLEARED },
        }),
      ),
    );
  } catch (e) {
    // The voucher is in Fortnox and not recorded here: said loudly, so it can be entered by hand.
    console.error(`[fortnox] income ${id}: voucher ${label} was made but could not be recorded`, e);
    await markIncomeUncertain(claim);
    return fail(500, "income.exportUnrecorded", { values: { label } });
  }

  // After the record, or the lock would say SENT for a voucher that exists while Fortnox is asked again.
  const attachWarning = await attachBestEffort(token, fileId, created, `income ${id}`);

  return NextResponse.json({ id, voucher: created, label, attachWarning });
}
