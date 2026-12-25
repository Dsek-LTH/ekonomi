// Edit a product, or delete it and its log.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { isAlcoholFreeAbv } from "@/lib/stock/alcohol-free";
import { fail, orNotFound } from "@/lib/api/guard";
import { gateProduct } from "@/lib/api/stock-gate";
import { parseBody } from "@/lib/api/parse";
import { PatchStockProduct } from "@/lib/api/schemas/stock";
import {
  eanTaken,
  nameTaken,
  withBarcode,
  typedInternalCode,
  categoryGroup,
  resolveGroup,
} from "@/lib/server/stock-product-guard";
import { isInternalCode } from "@/lib/stock/barcode";
import { STOCKS } from "@/lib/stock/stocks";
import { priceUnpricedRows, replayProduct } from "@/lib/server/stock-replay";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gateProduct(id, "manage");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, PatchStockProduct);
  if (!parsed.ok) return parsed.res;
  const body = parsed.data;

  // Everything a patch may touch, so the change log can say what each field was.
  const existing = await prisma.stockProduct.findUnique({
    where: { id },
    select: {
      kind: true,
      name: true,
      groupId: true,
      category: true,
      abv: true,
      volumeMl: true,
      ean: true,
      costPriceOre: true,
      depositOre: true,
      shelfLifeMonths: true,
      systembolagetId: true,
      tags: true,
      receiptNames: true,
    },
  });
  if (!existing) return fail(404, "stock.productNotFound");

  // Checked against what the edit leaves behind: clearing the bottle size makes it unusable.
  const after = { ...existing, ...body };
  if (after.kind === "VOLUME" && !after.volumeMl) {
    return fail(422, "stock.calibrationNoVolume");
  }
  const traits = STOCKS[g.stock];
  // As when it is made: without a size a can drops out of the litres. Asked only when the size is what is edited, so
  // an old product without one can still be given a price or a receipt name.
  if (
    traits.filesRestaurangrapport &&
    after.kind === "UNIT" &&
    !after.volumeMl &&
    (body.volumeMl !== undefined || body.kind !== undefined)
  ) {
    return fail(422, "stock.sizeRequired");
  }
  if (traits.filesRestaurangrapport && (!after.category || after.abv == null)) {
    return fail(422, "stock.categoryRequired");
  }
  // Alcohol-free is not stocked (lib/stock/alcohol-free.ts).
  if (
    traits.filesRestaurangrapport &&
    isAlcoholFreeAbv(after.abv == null ? null : Number(after.abv))
  ) {
    return fail(422, "stock.alcoholFree");
  }
  if (!traits.usesOpenLevels && after.kind === "VOLUME") return fail(422, "stock.unitOnly");
  // Another group moves the product's value between two stock accounts, so it has to be this stock's. Where the
  // drink type is filed it alone decides the group, so a new drink type moves the product to that type's accounts.
  let groupId = body.groupId;
  if (traits.filesRestaurangrapport) {
    groupId = after.category ? await categoryGroup(g.stock, after.category) : undefined;
  } else if (groupId && !(await resolveGroup(g.stock, groupId))) {
    return fail(422, "stock.groupRequired");
  }

  // Excluding this product, so keeping its own barcode is not a clash. Marked as having none: keep
  // its own code if it has one, else give it one.
  const needsCode = body.noBarcode && !isInternalCode(existing.ean);
  if (body.noBarcode) {
    body.ean = needsCode ? undefined : existing.ean!;
  } else if (typedInternalCode(body.ean, existing.ean)) {
    return fail(422, "stock.internalCodeTyped");
  }

  if (body.ean) {
    const clash = await eanTaken(body.ean, id);
    if (clash) return clash;
  }
  if (body.name) {
    const clash = await nameTaken(body.name, id);
    if (clash) return clash;
  }

  const save = (ean: string | undefined) => {
    const data = {
      name: body.name,
      kind: body.kind,
      groupId,
      category: traits.filesRestaurangrapport ? body.category : undefined,
      abv: body.abv,
      volumeMl: body.volumeMl,
      ean,
      costPriceOre: body.costPriceOre,
      depositOre: body.depositOre,
      shelfLifeMonths: body.shelfLifeMonths,
      systembolagetId: body.systembolagetId,
      // `undefined` leaves the list; an empty list is a real edit.
      tags: body.tags,
      receiptNames: body.receiptNames,
    };

    /**
     * What this patch actually changes, field by field, compared as text (read by a person, see
     * StockProductChange). The price change is silent by design: it affects the next delivery and rows
     * that had no price (StockEntry.unitCostOre), so it must be traceable.
     */
    const asText = (v: unknown): string | null =>
      v == null ? null : Array.isArray(v) ? v.join(", ") : String(v);
    const edits = Object.entries(data).flatMap(([field, next]) => {
      if (next === undefined) return [];
      const before = asText(existing[field as keyof typeof existing]);
      const after = asText(next);
      return before === after ? [] : [{ field, fromValue: before, toValue: after }];
    });

    return prisma.$transaction(async (tx) => {
      const row = await tx.stockProduct.update({
        where: { id },
        data,
        select: { id: true },
      });
      if (edits.length > 0) {
        await tx.stockProductChange.createMany({
          data: edits.map((e) => ({ ...e, productId: id, actorId: g.actor.id })),
        });
      }
      // A price only reaches rows that have none: a cellar counted before it was priced.
      if (body.costPriceOre != null && (await priceUnpricedRows(tx, id, body.costPriceOre)) > 0) {
        await replayProduct(tx, id);
      }
      return row;
    });
  };
  // Only a new or changed barcode can clash.
  const updated = await orNotFound(
    () =>
      needsCode || body.ean ? withBarcode(needsCode ? null : body.ean!, save, id) : save(undefined),
    "stock.productNotFound",
  );
  if (updated instanceof NextResponse) return updated;

  return new Response(null, { status: 204 });
}

/**
 * Delete a product and everything the log holds about it. The shelf's value changes retroactively
 * and purchased volumes behind a filed restaurangrapport stop reproducing, so a reported product
 * should be corrected rather than deleted. A product with board withdrawals still to invoice is refused:
 * they go with their entries, and they are money owed. The order is the foreign key order (all `Restrict` in
 * the schema, so this stays the only route that can delete):
 *   1. `correctsId` cleared first (Postgres checks RESTRICT immediately, not at statement end).
 *   2. The entries. 3. The change trail. 4. The product (its edits cascade).
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gateProduct(id, "manage");
  if (!g.ok) return g.res;

  const gone = await orNotFound<{ owed: number } | { entries: number }>(
    () =>
      prisma.$transaction(async (tx) => {
        const owed = await tx.boardWithdrawal.count({
          where: { entry: { productId: id }, invoiceLineId: null },
        });
        if (owed > 0) return { owed };
        await tx.stockEntry.updateMany({
          where: { productId: id, correctsId: { not: null } },
          data: { correctsId: null },
        });
        const entries = await tx.stockEntry.deleteMany({ where: { productId: id } });
        await tx.stockChange.deleteMany({ where: { productId: id } });
        await tx.stockProduct.delete({ where: { id } });
        return { entries: entries.count };
      }),
    "stock.productNotFound",
  );
  if (gone instanceof NextResponse) return gone;
  if ("owed" in gone) {
    return fail(409, "stock.withdrawalsOpen", { values: { count: gone.owed } });
  }
  return NextResponse.json(gone);
}
