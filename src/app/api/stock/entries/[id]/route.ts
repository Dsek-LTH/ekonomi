// Correcting a row that belongs to the cellar rather than a night (delivery, stocktake, write-off).
// The row is changed in place, and the before-state and who changed it go to StockChange. The shelf is
// checked last, when the later counts have been re-derived (lib/server/stock-replay.ts). A move between
// two places is two rows of one product, and they are changed or removed together.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { gateEntry } from "@/lib/api/stock-gate";
import { parseBody } from "@/lib/api/parse";
import { PatchStockEntry } from "@/lib/api/schemas/stock";
import type { StockEntryKind } from "@/lib/domain/types";
import { entryFault } from "@/lib/stock/entry";
import type { OpenBottles } from "@/lib/stock/levels";
import { assertPossible, NEGATIVE_STOCK, openColumns, openOf } from "@/lib/server/stock-state";
import { replayProduct } from "@/lib/server/stock-replay";
import { assertPlacesPossible, MOVE_KINDS } from "@/lib/server/stock-move";
import { fiscalYearAround, type During } from "@/lib/server/fiscal-year";
import { bulkTransaction, type TxClient } from "@/lib/server/tx";
import type { Prisma } from "@/lib/generated/prisma/client";
import { isoDay } from "@/lib/domain/date";

const TAKES_OUT: StockEntryKind[] = ["CHECKOUT", "WASTE", "SPOILAGE", "ISSUE", "SUPPLIER_RETURN"];

/** The figure a row shows a person: positive, in things. */
const shown = (e: {
  kind: StockEntryKind;
  units: number;
  spilledQty: number;
  level: number;
  open80: number;
  open60: number;
  open40: number;
  open20: number;
}): number => {
  if (e.kind === "WASTE") return Math.abs(e.spilledQty);
  if (e.level === 0) return Math.abs(e.units);
  // Widened to `number`: `level` is a column, and an unknown rung reads as nothing.
  const at: Record<number, number> = openOf(e);
  return Math.abs(at[e.level] ?? 0);
};

const ENTRY = {
  id: true,
  productId: true,
  kind: true,
  level: true,
  units: true,
  open80: true,
  open60: true,
  open40: true,
  open20: true,
  spilledQty: true,
  occurredAt: true,
  createdAt: true,
  note: true,
  eventId: true,
  batchId: true,
  placeId: true,
} as const;

type Entry = Prisma.StockEntryGetPayload<{ select: typeof ENTRY }>;

/** The rows that change with this one: both ends of a move, else only itself. */
async function together(entry: Entry): Promise<Entry[]> {
  if (!entry.placeId || !entry.batchId) return [entry];
  return prisma.stockEntry.findMany({
    where: {
      batchId: entry.batchId,
      productId: entry.productId,
      kind: { in: [...MOVE_KINDS] },
      placeId: { not: null },
    },
    select: ENTRY,
  });
}

/** Refuse what the log cannot hold: a shelf below zero, or a place that returned more than it took. */
async function assertHolds(
  tx: TxClient,
  product: Parameters<typeof assertPossible>[1],
  rows: readonly Entry[],
  years: readonly (During | null)[],
) {
  await replayProduct(tx, product.id);
  await assertPossible(tx, product);
  if (rows.some((r) => r.placeId)) await assertPlacesPossible(tx, rows, years);
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gateEntry(id, "manage");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, PatchStockEntry);
  if (!parsed.ok) return parsed.res;

  const entry = await prisma.stockEntry.findUnique({ where: { id }, select: ENTRY });
  if (!entry) return fail(404, "stock.entryNotFound");
  // A night's figures are the sheet's business, and a board member's withdrawal the tab's.
  if (entry.eventId) return fail(422, "stock.onTheSheet");
  if (entry.kind === "WITHDRAWAL") return fail(422, "stock.onTheBoardTab");
  if (entry.kind === "COUNT") return fail(422, "stock.recountInstead");

  const product = await prisma.stockProduct.findUnique({
    where: { id: entry.productId },
    select: {
      id: true,
      kind: true,
      volumeMl: true,
    },
  });
  if (!product) return fail(404, "stock.productNotFound");

  const was = shown(entry);
  const qty = parsed.data.qty;

  // Only the size changes: rung and direction are what the row is.
  const signOf = (kind: StockEntryKind) => (TAKES_OUT.includes(kind) ? -1 : 1);
  const sign = signOf(entry.kind);
  const open: OpenBottles = {};
  let units = 0;
  let spilledQty = 0;
  if (entry.kind === "WASTE") spilledQty = qty;
  else if (entry.level === 0) units = sign * qty;
  else open[entry.level as 80] = sign * qty;

  const fault = entryFault({ kind: entry.kind, units, open, spilledQty }, product);
  if (fault) return fail(422, `stock.${fault}`);

  const rows = await together(entry);
  // A place's net is per räkenskapsår, so a new date is checked in the year it leaves and the one it enters.
  const days = [isoDay(entry.occurredAt), parsed.data.occurredAt ?? isoDay(entry.occurredAt)];
  const years = entry.placeId ? await Promise.all(days.map((d) => fiscalYearAround(d))) : [];

  const updated = await bulkTransaction(async (tx) => {
    for (const row of rows) {
      await tx.stockEntry.update({
        where: { id: row.id },
        data: {
          // The other end of a move is the same figure the other way.
          units: units * sign * signOf(row.kind),
          ...openColumns(open),
          spilledQty,
          occurredAt: parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : undefined,
          note: parsed.data.note === undefined ? undefined : (parsed.data.note ?? null),
        },
      });
      await tx.stockChange.create({
        data: {
          entryId: row.id,
          productId: row.productId,
          action: "UPDATE",
          kind: row.kind,
          level: row.level,
          fromQty: was,
          toQty: qty,
          actorId: g.actor.id,
        },
      });
    }
    await assertHolds(tx, product, rows, years);
    return true;
  }).catch((e: Error) => e.message);

  if (updated !== true) return fail(422, typeof updated === "string" ? updated : NEGATIVE_STOCK);
  return NextResponse.json({ id });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gateEntry(id, "manage");
  if (!g.ok) return g.res;

  const entry = await prisma.stockEntry.findUnique({ where: { id }, select: ENTRY });
  if (!entry) return fail(404, "stock.entryNotFound");
  if (entry.eventId) return fail(422, "stock.onTheSheet");
  if (entry.kind === "WITHDRAWAL") return fail(422, "stock.onTheBoardTab");

  const product = await prisma.stockProduct.findUnique({
    where: { id: entry.productId },
    select: {
      id: true,
      kind: true,
      volumeMl: true,
    },
  });
  if (!product) return fail(404, "stock.productNotFound");

  const rows = await together(entry);
  const years = entry.placeId ? [await fiscalYearAround(isoDay(entry.occurredAt))] : [];

  const gone = await bulkTransaction(async (tx) => {
    for (const row of rows) {
      await tx.stockEntry.delete({ where: { id: row.id } });
      await tx.stockChange.create({
        data: {
          entryId: row.id,
          productId: row.productId,
          action: "DELETE",
          kind: row.kind,
          level: row.level,
          fromQty: shown(row),
          actorId: g.actor.id,
        },
      });
    }
    await assertHolds(tx, product, rows, years);
    return true;
  }).catch((e: Error) => e.message);

  if (gone !== true) return fail(422, typeof gone === "string" ? gone : NEGATIVE_STOCK);
  // 204 rather than `{ ok: true }` (lib/api/guard.ts rules that shape out).
  return new Response(null, { status: 204 });
}
