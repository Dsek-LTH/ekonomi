import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  capabilities: ["ALCOHOL_STOCK_MANAGE"] as string[],
  /** What the log says the shelf holds, as a summed row. */
  sums: {
    units: 0,
    open80: 0,
    open60: 0,
    open40: 0,
    open20: 0,
    valueDeltaOre: 0,
  } as Record<string, number>,
  product: {
    id: "p1",
    stockId: "alcohol",
    kind: "UNIT" as string,
    category: "OL" as string,
    volumeMl: 330 as number | null,
    costPriceOre: 1200,
    shelfLifeMonths: 9,
  },
  create: vi.fn(),
  change: vi.fn(),
  createManyAndReturn: vi.fn(),
  createMany: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "stockare",
  loadUser: async () => ({
    name: "Källarmästare",
    email: "k@dsek.se",
    studentId: "ka1234sm-s",
    roles: ["STOCKARE"],
    capabilities: h.capabilities,
  }),
}));

const entryTable = {
  aggregate: async () => ({ _sum: h.sums }),
  create: h.create,
  createManyAndReturn: h.createManyAndReturn,
};

vi.mock("@/lib/server/db", () => ({
  prisma: {
    stockProduct: { findUnique: async () => h.product },
    // Writes go through the transaction only.
    stockEntry: { ...entryTable, create: undefined, createManyAndReturn: undefined },
    expense: { findUnique: async () => ({ id: "x1" }) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        stockEntry: entryTable,
        stockChange: { create: h.change, createMany: h.createMany },
      }),
  },
}));

const replay = vi.fn(async () => 0);
vi.mock("@/lib/server/stock-replay", () => ({ replayProduct: replay }));

const { POST } = await import("./route");

type Body = Record<string, unknown>;

const post = (body: Body) =>
  POST(
    new Request("http://test/api/stock/entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

/** A delivery of `units` cans, which is the simplest thing this route writes. */
const delivery = (over: Body = {}): Body => ({
  productId: "p1",
  kind: "PURCHASE",
  occurredAt: "2026-09-01",
  units: 24,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.capabilities = ["ALCOHOL_STOCK_MANAGE"];
  h.sums = { units: 0, open80: 0, open60: 0, open40: 0, open20: 0, valueDeltaOre: 0 };
  h.product = {
    id: "p1",
    stockId: "alcohol",
    kind: "UNIT",
    category: "OL",
    volumeMl: 330,
    costPriceOre: 1200,
    shelfLifeMonths: 9,
  };
  h.create.mockResolvedValue({ id: "e1" });
  h.change.mockResolvedValue({});
  h.createManyAndReturn.mockResolvedValue([{ id: "e1" }]);
  h.createMany.mockResolvedValue({ count: 1 });
});

describe("POST /api/stock/entries", () => {
  it("refuses anybody who may only read the stock", async () => {
    h.capabilities = ["ALCOHOL_STOCK_VIEW"];
    const res = await post(delivery());
    expect(res.status).toBe(403);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("books a delivery and prices it at what the product costs today", async () => {
    const res = await post(delivery({ units: 24 }));
    expect(res.status).toBe(201);
    const data = h.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ productId: "p1", kind: "PURCHASE", units: 24 });
    expect(data.valueDeltaOre).toBe(24 * 1200);
    expect(data.unitCostOre).toBe(1200);
    // A delivery is the one kind that arrives with an age.
    expect(data.bestBefore).toEqual(new Date("2027-06-01"));
    expect(replay).toHaveBeenCalledWith(expect.anything(), "p1");
  });

  it("will not take out stock that is not there", async () => {
    // The shelf holds four and six are written off.
    h.sums = { ...h.sums, units: 4 };
    const res = await post(delivery({ kind: "SPOILAGE", units: -6 }));
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({ error: "stock.notThatManySealed" });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("takes out what is there", async () => {
    h.sums = { ...h.sums, units: 24, valueDeltaOre: 24 * 1200 };
    const res = await post(delivery({ kind: "SPOILAGE", units: -6 }));
    expect(res.status).toBe(201);
    expect(h.create.mock.calls[0][0].data.valueDeltaOre).toBe(-6 * 1200);
  });

  it("leaves a night's movements, moves and the board's to their own routes", async () => {
    h.sums = { ...h.sums, units: 24 };
    for (const kind of ["CHECKOUT", "RETURN", "WASTE", "ISSUE", "WITHDRAWAL", "CORRECTION"]) {
      const res = await post(delivery({ kind, units: -1 }));
      expect(res.status).toBe(422);
    }
    expect(h.create).not.toHaveBeenCalled();
  });

  it("refuses a delivery that takes stock away", async () => {
    // A kind and a sign that disagree is a row nobody can read later.
    const res = await post(delivery({ units: -24 }));
    expect(res.status).toBe(422);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("answers 404 for a product that is not there", async () => {
    h.product = null as unknown as typeof h.product;
    const res = await post(delivery());
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({ error: "stock.productNotFound" });
  });

  describe("a stocktake", () => {
    it("writes the counted figure per rung, in one statement", async () => {
      const res = await post({
        productId: "p1",
        kind: "COUNT",
        occurredAt: "2026-09-01",
        counted: { sealed: 18 },
      });
      expect(res.status).toBe(201);
      expect(h.createManyAndReturn).toHaveBeenCalledTimes(1);
      const rows = h.createManyAndReturn.mock.calls[0][0].data;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: "COUNT", level: 0, countedQty: 18 });
      expect(replay).toHaveBeenCalledWith(expect.anything(), "p1");
    });

    it("writes a rung per level for a product counted by volume", async () => {
      h.product = { ...h.product, kind: "VOLUME", volumeMl: 700 };
      const res = await post({
        productId: "p1",
        kind: "COUNT",
        occurredAt: "2026-09-01",
        counted: { sealed: 3, open: { "80": 1, "40": 2 } },
      });
      expect(res.status).toBe(201);
      const rows = h.createManyAndReturn.mock.calls[0][0].data;
      expect(rows.map((r: { level: number }) => r.level)).toEqual([0, 80, 60, 40, 20]);
      expect(rows.map((r: { countedQty: number }) => r.countedQty)).toEqual([3, 1, 0, 2, 0]);
      // One change row per entry, paired by position.
      expect(h.createMany).toHaveBeenCalledTimes(1);
    });

    it("refuses a counted figure on anything but a stocktake", async () => {
      const res = await post(delivery({ counted: { sealed: 4 } }));
      expect(res.status).toBe(422);
      await expect(res.json()).resolves.toMatchObject({
        error: "stock.countedOnStocktakeOnly",
      });
    });
  });
});
