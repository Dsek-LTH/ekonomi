import { describe, expect, it, vi } from "vitest";

const entry = (id: string, kind: string) => ({
  id,
  kind,
  level: 0,
  units: -1,
  open80: 0,
  open60: 0,
  open40: 0,
  open20: 0,
  countedQty: null,
  valueDeltaOre: 0,
  occurredAt: new Date("2026-10-01T00:00:00Z"),
  createdAt: new Date("2026-10-01T12:00:00Z"),
  note: null,
  actor: { name: "Källarmästare" },
});

vi.mock("@/lib/server/db", () => ({
  prisma: {
    stockEntry: {
      findMany: async () => [entry("bought", "PURCHASE"), entry("taken", "WITHDRAWAL")],
    },
    stockChange: { findMany: async () => [] },
  },
}));

const { getProductCellar } = await import("./stock");

describe("getProductCellar", () => {
  it("does not offer to correct a board member's withdrawal, which the route refuses", async () => {
    const rows = await getProductCellar("p1");
    expect(Object.fromEntries(rows.map((r) => [r.id, r.fixable]))).toEqual({
      bought: true,
      taken: false,
    });
  });
});
