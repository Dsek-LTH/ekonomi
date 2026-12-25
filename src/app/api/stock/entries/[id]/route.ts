// Correcting a row that belongs to the cellar rather than a night (delivery, stocktake, write-off).
// The row is changed in place, and the before-state and who changed it go to StockChange. The shelf is
// checked last, when the later counts have been re-derived (lib/server/stock-replay.ts). A move between
// two places is two rows of one product, and they are changed or removed together.

import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { gateEntry } from "@/lib/api/stock-gate";
import { parseBody } from "@/lib/api/parse";
import { PatchStockEntry } from "@/lib/api/schemas/stock";
import type { StockEntryKind } from "@/lib/domain/types";
import { cellQty } from "@/lib/stock/cells";
import { entryFault } from "@/lib/stock/entry";
import type { OpenBottles } from "@/lib/stock/levels";
import { assertPossible, openColumns, openOf } from "@/lib/server/stock-state";
import { replayProduct } from "@/lib/server/stock-replay";
import { assertPlacesPossible, MOVE_KINDS } from "@/lib/server/stock-move";
import { fiscalYearAround, type During } from "@/lib/server/fiscal-year";
import { bulkTransaction, orRefusal, type TxClient } from "@/lib/server/tx";
import type { Prisma } from "@/lib/generated/prisma/client";
import { isoDay } from "@/lib/domain/date";

const TAKES_OUT: StockEntryKind[] = ["CHECKOUT", "WASTE", "SPOILAGE", "ISSUE", "SUPPLIER_RETURN"];

/** The figure a row shows a person: positive, in things. */
const shown = (e: Entry): number => cellQty({ ...e, open: openOf(e) });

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
  eventId: true,
  batchId: true,
  placeId: true,
} as const;

type Entry = Prisma.StockEntryGetPayload<{ select: typeof ENTRY }>;

/** The row with its product, where it may be changed here. */
async function loadOwn(id: string) {
  const entry = await prisma.stockEntry.findUnique({
    where: { id },
    select: { ...ENTRY, product: { select: { id: true, kind: true, volumeMl: true } } },
  });
  if (!entry) return { ok: false as const, res: fail(404, "stock.entryNotFound") };
  // A night's figures are the sheet's business, and a board member's withdrawal the tab's.
  if (entry.eventId) return { ok: false as const, res: fail(422, "stock.onTheSheet") };
  if (entry.kind === "WITHDRAWAL")
    return { ok: false as const, res: fail(422, "stock.onTheBoardTab") };
  return { ok: true as const, entry, product: entry.product };
}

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

/** The räkenskapsår a place's net is checked in. None for a row without a place. */
const yearsOf = async (entry: Entry) =>
  entry.placeId ? [await fiscalYearAround(isoDay(entry.occurredAt))] : [];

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

  const own = await loadOwn(id);
  if (!own.ok) return own.res;
  const { entry, product } = own;
  // An old CORRECTION goes either way, so its figure alone does not say what it should be.
  if (entry.kind === "COUNT" || entry.kind === "CORRECTION") {
    return fail(422, "stock.recountInstead");
  }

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
  const years = await yearsOf(entry);

  const updated = await bulkTransaction(async (tx) => {
    for (const row of rows) {
      await tx.stockEntry.update({
        where: { id: row.id },
        data: {
          // The other end of a move is the same figure the other way.
          units: units * sign * signOf(row.kind),
          ...openColumns(open),
          spilledQty,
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
  }).catch(orRefusal<string>);

  if (typeof updated === "string") return fail(422, updated);
  return new Response(null, { status: 204 });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gateEntry(id, "manage");
  if (!g.ok) return g.res;

  const own = await loadOwn(id);
  if (!own.ok) return own.res;
  const { entry, product } = own;

  const rows = await together(entry);
  const years = await yearsOf(entry);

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
  }).catch(orRefusal<string>);

  if (typeof gone === "string") return fail(422, gone);
  // 204 rather than `{ ok: true }` (lib/api/guard.ts rules that shape out).
  return new Response(null, { status: 204 });
}
