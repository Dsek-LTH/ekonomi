import "server-only";

// What a board withdrawal (stock-issue.ts) and a move (stock-move.ts) have in common: several products in one submit,
// all or nothing.
import { heldOnHandMany } from "./stock-state";
import { replayProduct } from "./stock-replay";
import type { TxClient } from "./tx";
import type { StockSlug } from "@/lib/stock/stocks";

export interface BatchLine {
  productId: string;
  units: number;
}

export type BatchRefusal = {
  ok: false;
  error: string;
  values?: Record<string, string | number>;
};

/** One line per product: the same product twice in a submit is one figure. */
export function wantedOf(lines: readonly BatchLine[]): Map<string, number> {
  const wanted = new Map<string, number>();
  for (const line of lines) {
    wanted.set(line.productId, (wanted.get(line.productId) ?? 0) + line.units);
  }
  return wanted;
}

/** The products of a batch, or null when one of them is not in this stock. */
export async function batchProducts(
  tx: TxClient,
  stock: StockSlug,
  wanted: ReadonlyMap<string, number>,
) {
  const products = await tx.stockProduct.findMany({
    where: { id: { in: [...wanted.keys()] }, stockId: stock },
    select: { id: true, name: true, kind: true, volumeMl: true, costPriceOre: true },
  });
  return products.length === wanted.size ? products : null;
}

type BatchProduct = NonNullable<Awaited<ReturnType<typeof batchProducts>>>[number];

/** The refusal of the first product storage does not hold enough of, or null. A shelf below zero has no cost to charge. */
export async function shelfShort(
  tx: TxClient,
  products: readonly BatchProduct[],
  wanted: ReadonlyMap<string, number>,
): Promise<BatchRefusal | null> {
  const held = await heldOnHandMany(tx, products);
  for (const p of products) {
    const have = held.get(p.id)!.units;
    const want = wanted.get(p.id)!;
    if (want > have) {
      return {
        ok: false,
        error: "stock.notEnoughOnShelf",
        values: { name: p.name, have: Math.max(0, have), want },
      };
    }
  }
  return null;
}

/** Write one product's rows of the batch with their trail, and settle its log. Answers with the rows' ids, in order. */
export async function writeBatchRows(
  tx: TxClient,
  product: Pick<BatchProduct, "id" | "costPriceOre">,
  rows: readonly {
    kind: "WITHDRAWAL" | "ISSUE" | "RETURN";
    /** Signed, as the log stores it. */
    units: number;
    placeId?: string;
  }[],
  batch: { batchId: string; occurredAt: Date; actorId: string },
): Promise<string[]> {
  const ids: string[] = [];
  for (const row of rows) {
    const entry = await tx.stockEntry.create({
      data: {
        ...batch,
        ...row,
        productId: product.id,
        // What it cost when this was written. The value it moves is settled by the replay below.
        unitCostOre: product.costPriceOre,
      },
      select: { id: true },
    });
    await tx.stockChange.create({
      data: {
        entryId: entry.id,
        productId: product.id,
        action: "CREATE",
        kind: row.kind,
        level: 0,
        toQty: Math.abs(row.units),
        actorId: batch.actorId,
      },
    });
    ids.push(entry.id);
  }
  // The moving average at these rows' place in the log, and every later row's after them.
  await replayProduct(tx, product.id);
  return ids;
}
