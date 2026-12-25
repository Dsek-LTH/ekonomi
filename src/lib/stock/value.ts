// Stock value by moving average cost. Value and quantity are stored, never a unit cost, so
// emptying a product takes its value to exactly zero (the last withdrawal takes what is left).

import type { StockEntryKind } from "@/lib/domain/types";

export interface Valued {
  qty: number;
  valueOre: number;
}

/** The quantity value rides on: whole unopened units. Opening a bottle drops it, so its cost leaves with it. */
export const costBasis = (amount: { units: number }): number => amount.units;

/**
 * What it costs to take `qtyOut` off a stock worth `held.valueOre`, returned positive.
 * Taking the whole lot takes the whole value to the öre, not the rounded share. Nothing held costs zero.
 */
export function costOfRemoval(held: Valued, qtyOut: number): number {
  if (qtyOut <= 0 || held.qty <= 0) return 0;
  if (qtyOut >= held.qty) return held.valueOre;
  return Math.round((held.valueOre * qtyOut) / held.qty);
}

/**
 * What a delivery is worth: the unit cost copied off the product when the row is written, times units.
 * Zero when the product is unpriced.
 */
export function purchaseValueOre(units: number, unitCostOre: number | null | undefined): number {
  if (unitCostOre == null) return 0;
  return Math.round(unitCostOre * units);
}

/**
 * What one movement does to the stock's value, in öre. Used both by /api/stock/entries and by whole event sheets.
 *
 * A delivery is worth what was paid. Stock leaving takes the moving average at this moment.
 * Stock arriving takes the same average, or the product's cost when the shelf is empty (an
 * opening stocktake or a night that took it all), so arrivals are never booked at nothing.
 */
export function valueDelta(
  held: Valued,
  change: { kind: StockEntryKind; units: number; unitCostOre?: number | null },
): number {
  if (change.kind === "PURCHASE") return purchaseValueOre(change.units, change.unitCostOre);
  if (change.kind === "SUPPLIER_RETURN") return -supplierReturnOre(held, change);

  const qty = costBasis({ units: change.units });
  if (qty < 0) return -costOfRemoval(held, -qty);
  if (qty > 0) {
    return held.qty > 0
      ? Math.round((held.valueOre * qty) / held.qty)
      : purchaseValueOre(qty, change.unitCostOre);
  }
  return 0;
}

/**
 * What sending sealed units back to the seller takes off the stock, positive. The refund is the purchase price,
 * so that is what leaves. Never more than the shelf is worth, and the last units take what is left, so a price
 * that has risen since the delivery cannot leave the shelf empty with value on it, or worth less than nothing.
 * Unpriced, it leaves at the moving average like any removal.
 */
function supplierReturnOre(held: Valued, change: { units: number; unitCostOre?: number | null }) {
  const qtyOut = -costBasis({ units: change.units });
  if (qtyOut <= 0 || held.qty <= 0) return 0;
  if (qtyOut >= held.qty || change.unitCostOre == null) return costOfRemoval(held, qtyOut);
  return Math.min(purchaseValueOre(qtyOut, change.unitCostOre), held.valueOre);
}
