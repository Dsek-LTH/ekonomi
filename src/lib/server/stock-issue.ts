import "server-only";

// Writing and undoing a batch of withdrawals on the board's tab, several products in one submit: stock that left
// storage and is not expected back. A move to or from a place is lib/server/stock-move.ts.
import {
  batchProducts,
  shelfShort,
  wantedOf,
  writeBatchRows,
  type BatchLine,
  type BatchRefusal,
} from "./stock-batch";
import { replayProduct } from "./stock-replay";
import type { TxClient } from "./tx";
import type { StockSlug } from "@/lib/stock/stocks";

export type IssueResult =
  | { ok: true; entries: { id: string; productId: string; units: number }[]; duplicate: boolean }
  | BatchRefusal;

/**
 * Take `lines` off the shelf in one batch. All or nothing: a line the log cannot cover refuses the whole batch and
 * names the product, because a shelf below zero has no cost to charge. A batch already written is answered with
 * what it wrote, so a retried submit is harmless. One changed since it was written is refused, or the change would
 * look saved.
 */
export async function issueBatch(
  tx: TxClient,
  args: {
    stock: StockSlug;
    batchId: string;
    occurredAt: Date;
    lines: readonly BatchLine[];
    actorId: string;
  },
): Promise<IssueResult> {
  const wanted = wantedOf(args.lines);

  const already = await tx.stockEntry.findMany({
    where: { batchId: args.batchId },
    select: { id: true, productId: true, units: true, occurredAt: true },
  });
  if (already.length > 0) {
    const same =
      already.length === wanted.size &&
      already.every(
        (e) =>
          wanted.get(e.productId) === -e.units &&
          e.occurredAt.getTime() === args.occurredAt.getTime(),
      );
    if (!same) return { ok: false, error: "stock.batchChanged" };
    return {
      ok: true,
      duplicate: true,
      entries: already.map((e) => ({ id: e.id, productId: e.productId, units: -e.units })),
    };
  }

  const products = await batchProducts(tx, args.stock, wanted);
  if (!products) return { ok: false, error: "stock.productNotFound" };
  const short = await shelfShort(tx, products, wanted);
  if (short) return short;

  const { batchId, occurredAt, actorId } = args;
  const entries: { id: string; productId: string; units: number }[] = [];
  for (const p of products) {
    const units = wanted.get(p.id)!;
    const [id] = await writeBatchRows(tx, p, [{ kind: "WITHDRAWAL", units: -units }], {
      batchId,
      occurredAt,
      actorId,
    });
    entries.push({ id, productId: p.id, units });
  }
  return { ok: true, duplicate: false, entries };
}

/** Remove one entry of a batch, with its trail, and settle the product again. */
export async function removeIssueEntry(
  tx: TxClient,
  entry: { id: string; productId: string; units: number },
  actorId: string,
): Promise<void> {
  await tx.stockEntry.delete({ where: { id: entry.id } });
  await tx.stockChange.create({
    data: {
      entryId: entry.id,
      productId: entry.productId,
      action: "DELETE",
      kind: "WITHDRAWAL",
      level: 0,
      fromQty: Math.abs(entry.units),
      actorId,
    },
  });
  await replayProduct(tx, entry.productId);
}
