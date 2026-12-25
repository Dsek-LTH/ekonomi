// A board member logging what they took from the café stock. The goods leave the stock at cost like any removal
// (a WITHDRAWAL in the log, which the daily voucher carries), and the member owes the cost price for them.

import { NextResponse } from "next/server";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { CreateBoardWithdrawal } from "@/lib/api/schemas/board";
import { BOARD_STOCK, boardPriceOf } from "@/lib/data/board";
import { today } from "@/lib/domain/date";
import { canBookkeep, hasBoardTab } from "@/lib/domain/permissions";
import { prisma } from "@/lib/server/db";
import { issueBatch } from "@/lib/server/stock-issue";
import { bulkTransaction } from "@/lib/server/tx";

export async function POST(req: Request) {
  const g = await gate();
  if (!g.ok) return g.res;
  const treasurer = canBookkeep(g.actor.capabilities);
  if (!treasurer && !hasBoardTab(g.actor.capabilities)) return fail(403, "board.noTab");

  const parsed = await parseBody(req, CreateBoardWithdrawal);
  if (!parsed.ok) return parsed.res;
  const body = parsed.data;

  // Somebody else's tab is the treasurer's to write on.
  const memberId = body.memberId ?? g.actor.id;
  if (memberId !== g.actor.id) {
    if (!treasurer) return fail(403, "board.notYourTab");
    const member = await prisma.user.findUnique({ where: { id: memberId }, select: { id: true } });
    if (!member) return fail(404, "board.memberNotFound");
  }
  if (body.occurredAt > today()) return fail(422, "board.futureDate");

  // The price is the product's cost price as it stands now. A product without one is not the board's to take.
  const products = await prisma.stockProduct.findMany({
    where: { id: { in: body.lines.map((l) => l.productId) }, stockId: BOARD_STOCK },
    select: { id: true, name: true, costPriceOre: true },
  });
  const priceOf = new Map(products.map((p) => [p.id, boardPriceOf(p)]));
  const nameOf = new Map(products.map((p) => [p.id, p.name]));
  if (body.lines.some((l) => priceOf.get(l.productId) == null)) return fail(422, "board.noPrice");

  const result = await bulkTransaction(async (tx) => {
    const issued = await issueBatch(tx, {
      stock: BOARD_STOCK,
      batchId: body.batchId,
      occurredAt: new Date(body.occurredAt),
      lines: body.lines.map((l) => ({ productId: l.productId, units: l.qty })),
      actorId: g.actor.id,
    });
    if (!issued.ok) return issued;
    if (issued.duplicate) {
      // The same goods sent again, now for somebody else, is not the same withdrawal.
      const others = await tx.boardWithdrawal.count({
        where: { entryId: { in: issued.entries.map((e) => e.id) }, memberId: { not: memberId } },
      });
      return others > 0 ? { ok: false as const, error: "stock.batchChanged" } : issued;
    }
    await tx.boardWithdrawal.createMany({
      data: issued.entries.map((e) => ({
        entryId: e.id,
        memberId,
        qty: e.units,
        unitPriceOre: priceOf.get(e.productId)!,
        loggedById: g.actor.id,
      })),
    });
    await tx.boardEvent.createMany({
      data: issued.entries.map((e) => ({
        kind: "LOGGED" as const,
        memberId,
        actorId: g.actor.id,
        productName: nameOf.get(e.productId)!,
        qty: e.units,
        unitPriceOre: priceOf.get(e.productId)!,
        takenOn: new Date(body.occurredAt),
      })),
    });
    return issued;
  });
  if (!result.ok) {
    const status = result.error === "stock.batchChanged" ? 409 : 422;
    return fail(status, result.error, { values: "values" in result ? result.values : undefined });
  }

  return NextResponse.json(
    { written: result.entries.length },
    { status: result.duplicate ? 200 : 201 },
  );
}
