import { describe, expect, it } from "vitest";
import type { StockLogRowDto } from "@/lib/data/stock";
import { changedLevels, groupLog, movedQty } from "./log-groups";

const row = (over: Partial<StockLogRowDto>): StockLogRowDto => ({
  id: "a",
  productId: "p",
  productName: "Fireball 70 cl",
  kind: "PURCHASE",
  units: 1,
  open: { 80: 0, 60: 0, 40: 0, 20: 0 },
  spilledQty: 0,
  valueDeltaOre: 100,
  occurredAt: "2026-11-20",
  recordedAt: "2026-12-06",
  actorName: "Maja Holm",
  ...over,
});

describe("groupLog", () => {
  it("gathers a delivery's products and adds up their value", () => {
    const groups = groupLog([
      row({ id: "a", expenseId: "e1" }),
      row({ id: "b", expenseId: "e1", productId: "q", valueDeltaOre: 250 }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.lines.map((l) => l.id)).toEqual(["a", "b"]);
    expect(groups[0]!.valueDeltaOre).toBe(350);
  });

  it("keeps apart what differs in utlägg, day, kind, person, note, place or member", () => {
    const rows = [
      row({ id: "a" }),
      row({ id: "b", expenseId: "e2" }),
      row({ id: "c", occurredAt: "2026-11-21" }),
      row({ id: "d", kind: "SPOILAGE" }),
      row({ id: "e", actorName: "Kim Ek" }),
      row({ id: "f", note: "Nollning" }),
      row({ id: "g", placeName: "Baren" }),
      row({ id: "h", memberId: "m" }),
      row({ id: "i", recordedAt: "2026-12-07" }),
    ];
    expect(groupLog(rows).map((g) => g.id)).toEqual(rows.map((r) => r.id));
  });

  it("holds a night together across days and people, naming each once", () => {
    const night = { eventId: "n", kind: undefined };
    const groups = groupLog([
      row({ ...night, id: "a" }),
      row({ ...night, id: "b", actorName: "Kim Ek", recordedAt: "2026-12-07" }),
      row({ ...night, id: "c" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.actorNames).toEqual(["Maja Holm", "Kim Ek"]);
  });
});

describe("movedQty", () => {
  it("counts a spill, which moves no stock, and otherwise the stock moved", () => {
    expect(movedQty(row({ kind: "WASTE", units: 0, spilledQty: 2 }))).toBe(-2);
    expect(movedQty(row({ units: 5 }))).toBe(5);
  });
});

describe("changedLevels", () => {
  it("names the levels any line ends up changed on, fullest first", () => {
    const none = { 80: 0, 60: 0, 40: 0, 20: 0 };
    const lines = [row({ open: { ...none, 20: 1 } }), row({ open: { ...none, 80: -1 } })];
    expect(changedLevels(lines)).toEqual([80, 20]);
    expect(changedLevels([row({})])).toEqual([]);
  });
});
