import { describe, expect, it } from "vitest";
import type { StockEntryKind } from "@/lib/domain/types";
import { buildStockReport, type ReportMovement } from "./report";

const groups = [
  { id: "beer", name: "Öl" },
  { id: "wine", name: "Vin" },
];
const products = [
  { id: "b", name: "Ölet", groupId: "beer" },
  { id: "a", name: "Ale", groupId: "beer" },
  { id: "w", name: "Vinet", groupId: "wine" },
];
const move = (
  productId: string,
  kind: StockEntryKind,
  units: number,
  valueDeltaOre: number,
  more: Partial<ReportMovement> = {},
): ReportMovement => ({
  productId,
  kind,
  units,
  valueDeltaOre,
  placeId: null,
  before: false,
  ...more,
});
const report = (movements: ReportMovement[], places: string[] = []) =>
  buildStockReport({ groups, products, movements, places: new Set(places) });

describe("buildStockReport", () => {
  it("puts every kind in one column, so a line adds up to what is left", () => {
    const { total } = report([
      move("a", "PURCHASE", 20, 2000, { before: true }),
      move("a", "PURCHASE", 10, 1000),
      move("a", "SUPPLIER_RETURN", -2, -200),
      move("a", "CHECKOUT", -12, -1200),
      move("a", "RETURN", 4, 400),
      move("a", "WASTE", 0, 0),
      move("a", "ISSUE", -1, -100),
      move("a", "WITHDRAWAL", -1, -100),
      move("a", "SPOILAGE", -1, -100),
      move("a", "COUNT", -2, -200),
      move("a", "CORRECTION", 1, 100),
    ]);
    expect(total.opening).toEqual({ units: 20, valueOre: 2000 });
    expect(total.purchased).toEqual({ units: 8, valueOre: 800 });
    expect(total.consumed).toEqual({ units: -10, valueOre: -1000 });
    expect(total.wasted).toEqual({ units: -1, valueOre: -100 });
    expect(total.adjusted).toEqual({ units: -1, valueOre: -100 });
    expect(total.closing).toEqual({ units: 16, valueOre: 1600 });
    for (const of of ["units", "valueOre"] as const) {
      const parts = [total.opening, total.purchased, total.consumed, total.wasted, total.adjusted];
      expect(parts.reduce((n, q) => n + q[of], 0)).toBe(total.closing[of]);
    }
  });

  it("leaves out products and types with nothing to say, and sorts by name", () => {
    const { groups: shown } = report([
      move("b", "PURCHASE", 1, 100),
      move("a", "PURCHASE", 1, 100, { before: true }),
    ]);
    expect(shown.map((g) => g.id)).toEqual(["beer"]);
    expect(shown[0].products.map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("keeps a product that sold out in the period", () => {
    const { total, groups: shown } = report([
      move("w", "PURCHASE", 5, 500, { before: true }),
      move("w", "CHECKOUT", -5, -500),
    ]);
    expect(shown[0].products).toHaveLength(1);
    expect(total.closing).toEqual({ units: 0, valueOre: 0 });
  });

  it("narrowed to places, says only what those took and brought back in the period", () => {
    const {
      columns,
      total,
      groups: shown,
    } = report(
      [
        move("a", "PURCHASE", 50, 5000),
        move("a", "ISSUE", -10, -1000, { placeId: "fridge" }),
        move("a", "RETURN", 3, 300, { placeId: "fridge" }),
        move("a", "ISSUE", -9, -900, { placeId: "fridge", before: true }),
        move("b", "ISSUE", -7, -700, { placeId: "other" }),
      ],
      ["fridge"],
    );
    expect(columns).toEqual(["taken", "returned", "net"]);
    expect(shown.flatMap((g) => g.products.map((p) => p.id))).toEqual(["a"]);
    expect(total.taken).toEqual({ units: 10, valueOre: 1000 });
    expect(total.returned).toEqual({ units: 3, valueOre: 300 });
    expect(total.net).toEqual({ units: 7, valueOre: 700 });
  });
});
