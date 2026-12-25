// Settle an export whose outcome was not known: the treasurer has looked in
// Fortnox and says whether the supplier invoice was made.
//
//   { outcome: "not_created" }                      let the lock go, to try again
//   { outcome: "created", givenNumber: "123" }      record it as exported
//
// Only for an uncertain export (lib/domain/export-claim.ts), which one sent long ago without an answer has become.
// One still running is not anybody's to settle. EXPORT_UNDO, as for an utlägg.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { canUnexport } from "@/lib/domain/permissions";
import { exportLock } from "@/lib/domain/export-claim";
import { fail, gate } from "@/lib/api/guard";
import { applied, commit } from "@/lib/api/stale-write";
import { parseBody } from "@/lib/api/parse";
import { Trimmed } from "@/lib/api/schemas/common";
import { asRead, CLEARED, loadInvoiceFor } from "@/lib/api/supplier-invoice-access";

const ReleaseBody = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("not_created") }),
  z.object({ outcome: z.literal("created"), givenNumber: Trimmed.regex(/^\d{1,10}$/) }),
]);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate(canUnexport, "supplierInvoice.noReleaseAccess");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, ReleaseBody);
  if (!parsed.ok) return parsed.res;
  const body = parsed.data;

  const access = await loadInvoiceFor(g.actor, id);
  if (!access.ok) return access.res;
  const { invoice } = access;
  const lock = exportLock(invoice.exportClaimState, invoice.exportClaimedAt, Date.now());
  if (lock === "exporting") return fail(409, "supplierInvoice.exportInProgress");
  if (lock === "free") return fail(409, "supplierInvoice.nothingToRelease");

  const where = asRead(invoice);

  const result = await commit(() =>
    prisma.$transaction(async (tx) => {
      if (body.outcome === "not_created") {
        applied(
          await tx.supplierInvoice.updateMany({ where, data: CLEARED }),
          "supplierInvoice.changedMeanwhile",
        );
        await tx.supplierInvoiceEvent.create({
          data: { invoiceId: invoice.id, type: "EXPORT_RELEASED", actorId: g.actor.id },
        });
        return "BOOKED" as const;
      }
      applied(
        await tx.supplierInvoice.updateMany({
          where,
          data: {
            ...CLEARED,
            status: "EXPORTED",
            fortnoxGivenNumber: body.givenNumber,
            exportedAt: new Date(),
            exportedById: g.actor.id,
          },
        }),
        "supplierInvoice.changedMeanwhile",
      );
      await tx.supplierInvoiceEvent.create({
        data: {
          invoiceId: invoice.id,
          type: "EXPORTED",
          actorId: g.actor.id,
          comment: body.givenNumber,
        },
      });
      return "EXPORTED" as const;
    }),
  );
  if (result instanceof NextResponse) return result;
  return NextResponse.json({ id: invoice.id, status: result });
}
