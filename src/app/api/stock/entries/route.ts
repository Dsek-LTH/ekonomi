// Write one movement of the cellar's own to the log: a delivery, a return to the seller, a write-off or a stocktake. A
// night's rows go through events/[id]/cells and moves through moves/. A mistake is corrected in place, see
// entries/[id]/route.ts.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { gateProduct } from "@/lib/api/stock-gate";
import { parseBody } from "@/lib/api/parse";
import { CreateStockEntry } from "@/lib/api/schemas/stock";
import { entryFault } from "@/lib/stock/entry";
import { LEVELS, isLevel, shortfall, type OpenBottles } from "@/lib/stock/levels";
import { heldOnHand, openColumns } from "@/lib/server/stock-state";
import { bestBeforeOf } from "@/lib/stock/expiry";
import { costBasis, valueDelta } from "@/lib/stock/value";
import { replayProduct } from "@/lib/server/stock-replay";
import { bulkTransaction } from "@/lib/server/tx";

// The product as a movement needs it.
function findProduct(id: string) {
  return prisma.stockProduct.findUnique({
    where: { id },
    select: {
      id: true,
      kind: true,
      volumeMl: true,
      costPriceOre: true,
      shelfLifeMonths: true,
    },
  });
}
type Product = NonNullable<Awaited<ReturnType<typeof findProduct>>>;

// A stocktake stores the counted figure per rung; the difference is derived by the replay
// (lib/stock/replay.ts).
async function recordStocktake(
  body: CreateStockEntry & { counted: NonNullable<CreateStockEntry["counted"]> },
  product: Product,
  actorId: string,
) {
  if (body.kind !== "COUNT") return fail(422, "stock.countedOnStocktakeOnly");
  const wanted = [
    { level: 0, qty: body.counted.sealed },
    ...LEVELS.map((level) => ({
      level,
      qty: body.counted?.open?.[level] ?? 0,
    })),
  ].filter((w) => product.kind === "VOLUME" || w.level === 0);

  // Two statements rather than ten (a VOLUME stocktake is five rungs).
  const made = await bulkTransaction(async (tx) => {
    const rows = await tx.stockEntry.createManyAndReturn({
      data: wanted.map((w) => ({
        productId: product.id,
        kind: "COUNT" as const,
        level: w.level,
        countedQty: w.qty,
        // The cost today, kept on the row so later price edits cannot move it.
        unitCostOre: product.costPriceOre,
        occurredAt: new Date(body.occurredAt),
        actorId: actorId,
        note: body.note ?? null,
      })),
      select: { id: true },
    });
    // In the order given, which pairs each row with its rung.
    await tx.stockChange.createMany({
      data: rows.map((row, i) => ({
        entryId: row.id,
        productId: product.id,
        action: "CREATE" as const,
        kind: "COUNT" as const,
        level: wanted[i].level,
        toQty: wanted[i].qty,
        actorId: actorId,
      })),
    });
    await replayProduct(tx, product.id);
    return rows.map((r) => r.id);
  });
  return NextResponse.json({ id: made[0] }, { status: 201 });
}

export async function POST(req: Request) {
  const parsed = await parseBody(req, CreateStockEntry);
  if (!parsed.ok) return parsed.res;
  const body = parsed.data;

  const g = await gateProduct(body.productId, "manage");
  if (!g.ok) return g.res;
  const product = await findProduct(body.productId);
  if (!product) return fail(404, "stock.productNotFound");

  // A stocktake states the shelf rather than moving anything.
  if (body.counted) return recordStocktake({ ...body, counted: body.counted }, product, g.actor.id);

  // What the log holds: to check the bottles are on the shelf and to price what leaves.
  const held = await heldOnHand(prisma, product, { withValue: true });

  // The body picks bottles already on a rung.
  const units = body.units ?? 0;
  const open: OpenBottles = {};
  for (const level of LEVELS) {
    const n = body.open?.[level] ?? 0;
    if (n !== 0) open[level] = n;
  }

  const level = body.level ?? 0;

  const takesOut = units < 0 || LEVELS.some((l) => (open[l] ?? 0) < 0);
  if (takesOut) {
    const pick = {
      sealed: Math.max(0, -units),
      open: Object.fromEntries(
        LEVELS.map((l) => [l, Math.max(0, -(open[l] ?? 0))]).filter(([, n]) => (n as number) > 0),
      ) as OpenBottles,
    };
    // Neither a write-off nor a return to the seller is a choice, so the ladder has no say.
    const bad = shortfall({ sealed: held.units, open: held.open }, pick);
    if (bad) return fail(422, `stock.${bad}`);
  }

  // The same rule the form applies, so the two cannot disagree.
  const fault = entryFault({ kind: body.kind, units, open }, product);
  if (fault) return fail(422, `stock.${fault}`);

  // A purchase brings what was paid and a return to the seller takes it. Anything else leaving costs
  // the moving average now, never recomputed (lib/stock/value.ts).
  const valueDeltaOre = valueDelta(
    { qty: costBasis({ units: held.units }), valueOre: held.valueOre },
    // The price now, which the row also captures.
    { kind: body.kind, units, unitCostOre: product.costPriceOre },
  );

  if (body.expenseId) {
    const expense = await prisma.expense.findUnique({
      where: { id: body.expenseId },
      select: { id: true },
    });
    if (!expense) return fail(422, "stock.expenseNotFound");
  }

  // Only a delivery brings stock in with an age. A return is as old as its delivery.
  const bestBeforeAt =
    body.kind === "PURCHASE" ? bestBeforeOf(body.occurredAt, product.shelfLifeMonths) : null;

  // The figure typed at the rung the row is about, which for an opened bottle is the rung rather than `units`.
  const movedQty = Math.abs(isLevel(level) ? (open[level] ?? 0) : units);

  // The row, its trail and what it changes for later rows, all or nothing.
  const entry = await bulkTransaction(async (tx) => {
    const made = await tx.stockEntry.create({
      data: {
        productId: product.id,
        kind: body.kind,
        units,
        ...openColumns(open),
        valueDeltaOre,
        // The price now, captured so re-pricing cannot move it.
        unitCostOre: product.costPriceOre,
        // On a delivery, also the shelf life, captured for the same reason (lib/stock/expiry.ts).
        // Null on other kinds.
        bestBefore: bestBeforeAt ? new Date(bestBeforeAt) : null,
        level,
        occurredAt: new Date(body.occurredAt),
        actorId: g.actor.id,
        expenseId: body.expenseId ?? null,
        note: body.note ?? null,
      },
      select: { id: true },
    });

    // Recorded as something somebody did, for the product's feed.
    await tx.stockChange.create({
      data: {
        entryId: made.id,
        productId: product.id,
        action: "CREATE",
        kind: body.kind,
        level,
        toQty: movedQty,
        actorId: g.actor.id,
      },
    });

    // A delivery dated before existing rows changes their cost, and a row before a count changes its difference.
    await replayProduct(tx, product.id);
    return made;
  });

  return NextResponse.json({ id: entry.id }, { status: 201 });
}
