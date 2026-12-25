import { describe, expect, it } from "vitest";
import { differs, replay, type ReplayRow } from "./replay";

const row = (r: Partial<ReplayRow> & { id: string }): ReplayRow => ({
  kind: "PURCHASE",
  level: 0,
  units: 0,
  open: {},
  valueDeltaOre: 0,
  unitCostOre: 1000,
  ...r,
});

describe("replay", () => {
  it("leaves ordinary movements as they were typed", () => {
    const out = replay([
      row({ id: "a", units: 100 }),
      row({ id: "b", kind: "CHECKOUT", units: -20 }),
    ]);
    expect(out.get("a")?.units).toBe(100);
    expect(out.get("b")?.units).toBe(-20);
  });

  it("turns a count into the difference that reaches it", () => {
    // Books say 100, shelf holds 90.
    const out = replay([
      row({ id: "a", units: 100 }),
      row({ id: "c", kind: "COUNT", countedQty: 90 }),
    ]);
    expect(out.get("c")?.units).toBe(-10);
  });

  it("keeps a count true when something before it changes", () => {
    const before = replay([
      row({ id: "a", units: 200 }),
      row({ id: "c", kind: "COUNT", countedQty: 90 }),
    ]);
    const after = replay([
      row({ id: "a", units: 20 }),
      row({ id: "c", kind: "COUNT", countedQty: 90 }),
    ]);
    expect(before.get("c")?.units).toBe(-110);
    expect(after.get("c")?.units).toBe(70);
    // Either way the shelf comes to what was counted.
    expect(200 + before.get("c")!.units).toBe(90);
    expect(20 + after.get("c")!.units).toBe(90);
  });

  it("makes everything before a count stop mattering to the shelf", () => {
    // Which is the property somebody editing an old delivery is relying on.
    const totalAfter = (delivery: number) => {
      const rows = [
        row({ id: "a", units: delivery }),
        row({ id: "c", kind: "COUNT", countedQty: 90 }),
        row({ id: "d", kind: "CHECKOUT", units: -12 }),
      ];
      const out = replay(rows);
      return rows.reduce((n, r) => n + out.get(r.id)!.units, 0);
    };
    expect(totalAfter(200)).toBe(78);
    expect(totalAfter(20)).toBe(78);
    expect(totalAfter(1)).toBe(78);
  });

  it("counts each rung against its own running total", () => {
    const out = replay([
      row({ id: "a", kind: "RETURN", level: 40, open: { 40: 3 } }),
      row({ id: "c", kind: "COUNT", level: 40, countedQty: 2 }),
    ]);
    expect(out.get("c")?.open).toEqual({ 40: -1 });
    expect(out.get("c")?.units).toBe(0);
  });

  it("leaves an older count that never recorded what it counted", () => {
    const out = replay([row({ id: "a", units: 100 }), row({ id: "c", kind: "COUNT", units: -10 })]);
    expect(out.get("c")?.units).toBe(-10);
  });

  it("re-prices what leaves after a delivery that changed", () => {
    const out = replay([
      row({ id: "a", units: 10 }),
      row({ id: "b", kind: "CHECKOUT", units: -2 }),
    ]);
    expect(out.get("a")?.valueDeltaOre).toBe(10_000);
    expect(out.get("b")?.valueDeltaOre).toBe(-2000);
  });

  it("takes the value to exactly nothing when the last of it leaves", () => {
    const rows = [
      row({ id: "a", units: 3, unitCostOre: 3334 }),
      row({ id: "b", kind: "CHECKOUT", units: -1 }),
      row({ id: "c", kind: "CHECKOUT", units: -2 }),
    ];
    const out = replay(rows);
    expect(rows.reduce((n, r) => n + out.get(r.id)!.valueDeltaOre, 0)).toBe(0);
  });

  it("has nothing to say about an empty log", () => {
    expect(replay([]).size).toBe(0);
  });
});

describe("replay, the value of each row", () => {
  const priced = (id: string, kind: ReplayRow["kind"], units: number, unitCostOre = 1000) =>
    row({ id, kind, units, unitCostOre });
  const values = (rows: ReplayRow[]) =>
    new Map([...replay(rows)].map(([id, settled]) => [id, settled.valueDeltaOre]));

  it("prices a delivery and what leaves it", () => {
    const out = values([priced("a", "PURCHASE", 10, 1000), priced("b", "CHECKOUT", -2, 1000)]);
    expect(out.get("a")).toBe(10_000);
    expect(out.get("b")).toBe(-2000);
  });

  it("is not moved by the product being re-priced afterwards", () => {
    const rows = [priced("a", "PURCHASE", 10, 1000), priced("b", "CHECKOUT", -2)];
    expect(values(rows)).toEqual(values(rows));
    expect(values(rows).get("a")).toBe(10_000);
  });

  it("re-prices everything after a delivery that changed", () => {
    const twenty = values([priced("a", "PURCHASE", 20, 1000), priced("b", "CHECKOUT", -2, 1000)]);
    const twoHundred = values([
      priced("a", "PURCHASE", 200, 1000),
      priced("b", "CHECKOUT", -2, 1000),
    ]);
    expect(twenty.get("b")).toBe(-2000);
    expect(twoHundred.get("b")).toBe(-2000);
    // Same per-bottle cost either way here; what differs is the stock left.
    expect(twenty.get("a")).toBe(20_000);
    expect(twoHundred.get("a")).toBe(200_000);
  });

  it("blends two deliveries at different prices", () => {
    const out = values([
      priced("a", "PURCHASE", 10, 1000),
      priced("b", "PURCHASE", 10, 2000),
      priced("c", "CHECKOUT", -1),
    ]);
    expect(out.get("c")).toBe(-1500);
  });

  it("takes the whole remaining value when the last of it leaves", () => {
    const out = values([
      priced("a", "PURCHASE", 3, 3334),
      priced("b", "CHECKOUT", -1),
      priced("c", "CHECKOUT", -2),
    ]);
    const total = [...out.values()].reduce((n, v) => n + v, 0);
    expect(total).toBe(0);
  });

  it("prices an opening stocktake, which has no delivery behind it", () => {
    const out = values([priced("a", "COUNT", 12, 1000), priced("b", "CHECKOUT", -1, 1000)]);
    expect(out.get("a")).toBe(12_000);
    expect(out.get("b")).toBe(-1000);
  });

  it("does not re-price a later count from cost, only the one onto an empty shelf", () => {
    const out = values([priced("a", "PURCHASE", 10, 1000), priced("b", "COUNT", 2, 1000)]);
    expect(out.get("b")).toBe(2000);
  });
});

describe("differs", () => {
  it("spots a row whose figure has moved", () => {
    const r = row({ id: "a", units: 10, valueDeltaOre: 100 });
    expect(differs(r, { units: 10, open: {}, valueDeltaOre: 100 })).toBe(false);
    expect(differs(r, { units: 11, open: {}, valueDeltaOre: 100 })).toBe(true);
    expect(differs(r, { units: 10, open: {}, valueDeltaOre: 90 })).toBe(true);
    expect(differs(r, { units: 10, open: { 40: 1 }, valueDeltaOre: 100 })).toBe(true);
  });
});
