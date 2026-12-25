// Taking a withdrawal back. The member may the day they logged it. After that it is the treasurer's, and once it
// is on an invoice it is nobody's: a mistake found then is put right on the invoice in Fortnox.

import { NextResponse } from "next/server";
import { fail, gate } from "@/lib/api/guard";
import { applied, commit } from "@/lib/api/stale-write";
import { stockholmDay } from "@/lib/domain/date";
import { canBookkeep } from "@/lib/domain/permissions";
import { prisma } from "@/lib/server/db";
import { removeIssueEntry } from "@/lib/server/stock-issue";
import { bulkTransaction } from "@/lib/server/tx";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await gate();
  if (!g.ok) return g.res;
  const { id } = await ctx.params;

  const w = await prisma.boardWithdrawal.findUnique({
    where: { id },
    select: {
      memberId: true,
      invoiceLineId: true,
      createdAt: true,
      qty: true,
      unitPriceOre: true,
      entry: {
        select: {
          id: true,
          productId: true,
          units: true,
          occurredAt: true,
          product: { select: { name: true } },
        },
      },
    },
  });
  const treasurer = canBookkeep(g.actor.capabilities);
  // Somebody else's withdrawal reads as missing to anybody but the treasurer.
  if (!w || (!treasurer && w.memberId !== g.actor.id)) return fail(404, "board.withdrawalNotFound");
  if (w.invoiceLineId) return fail(409, "board.alreadyInvoiced");

  const sameDay = stockholmDay.format(w.createdAt) === stockholmDay.format(new Date());
  if (!treasurer && !sameDay) return fail(403, "board.tooLate");

  const { id: entryId, productId, units, occurredAt, product } = w.entry;
  const removed = await commit(() =>
    bulkTransaction(async (tx) => {
      // Still on no invoice when the write lands: one being made at the same moment has counted it.
      applied(
        await tx.boardWithdrawal.deleteMany({ where: { id, invoiceLineId: null } }),
        "board.alreadyInvoiced",
      );
      // Who took it back stays on the tab's log.
      await removeIssueEntry(tx, { id: entryId, productId, units }, g.actor.id);
      await tx.boardEvent.create({
        data: {
          kind: "REMOVED",
          memberId: w.memberId,
          actorId: g.actor.id,
          productName: product.name,
          qty: w.qty,
          unitPriceOre: w.unitPriceOre,
          takenOn: occurredAt,
        },
      });
    }),
  );
  if (removed instanceof NextResponse) return removed;
  return new Response(null, { status: 204 });
}
