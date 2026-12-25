import "server-only";

import { replayProduct } from "./stock-replay";
import { assertAllPossible } from "./stock-state";
import type { TxClient } from "./tx";

/** Read each product's log forward, then refuse (undoing the transaction) if any of their shelves went below zero. */
export async function settleProducts(tx: TxClient, productIds: readonly string[]): Promise<void> {
  for (const id of productIds) await replayProduct(tx, id);
  const products = await tx.stockProduct.findMany({
    where: { id: { in: [...productIds] } },
    select: { id: true, kind: true, volumeMl: true },
  });
  await assertAllPossible(tx, products);
}
