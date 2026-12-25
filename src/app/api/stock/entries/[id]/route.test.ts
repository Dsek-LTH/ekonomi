import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  entry: {} as Record<string, unknown>,
  /** Both rows of a move, as the batch is read. */
  batch: [] as Record<string, unknown>[],
  /** What happened inside the transaction, in order. */
  calls: [] as string[],
  units: 0,
  taken: [] as { placeId: string; productId: string; units: bigint }[],
  update: vi.fn(),
  remove: vi.fn(),
  change: vi.fn(),
}));

vi.mock("@/lib/api/stock-gate", () => ({
  gateEntry: async () => ({ ok: true, actor: { id: "u1" }, stock: "cafe" }),
}));
vi.mock("@/lib/server/current-user", () => ({}));
vi.mock("@/lib/server/fiscal-year", () => ({ fiscalYearAround: async () => null }));
vi.mock("@/lib/server/stock-replay", () => ({
  replayProduct: async () => {
    h.calls.push("replay");
    return 0;
  },
}));
vi.mock("@/lib/server/db", () => {
  const stockEntry = {
    findUnique: async () => h.entry,
    findMany: async () => h.batch,
    aggregate: async () => {
      h.calls.push("shelf");
      return {
        _sum: { units: h.units, open80: 0, open60: 0, open40: 0, open20: 0, valueDeltaOre: 0 },
      };
    },
    update: h.update,
    delete: h.remove,
  };
  const tx = {
    stockEntry,
    stockChange: { create: h.change },
    $queryRaw: async () => {
      h.calls.push("places");
      return h.taken;
    },
  };
  return {
    prisma: {
      ...tx,
      $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
    },
  };
});

const { PATCH, DELETE } = await import("./route");

const row = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  productId: "p1",
  kind: "PURCHASE",
  level: 0,
  units: 24,
  open80: 0,
  open60: 0,
  open40: 0,
  open20: 0,
  spilledQty: 0,
  occurredAt: new Date("2026-09-01"),
  eventId: null,
  batchId: null,
  placeId: null,
  product: { id: "p1", kind: "UNIT", volumeMl: 330 },
  ...over,
});
const params = { params: Promise.resolve({ id: "e1" }) };
const patch = (body: unknown) =>
  PATCH(
    new Request("http://test", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    params,
  );
const remove = () => DELETE(new Request("http://test", { method: "DELETE" }), params);

beforeEach(() => {
  vi.clearAllMocks();
  h.calls = [];
  h.units = 10;
  h.taken = [];
  h.entry = row();
  h.batch = [];
});

describe("a movement of the shelf's own", () => {
  it.each([
    ["correcting", () => patch({ qty: 12 }), 204],
    ["removing", remove, 204],
  ])("checks the shelf after the later counts are settled, when %s", async (_, act, ok) => {
    expect((await act()).status).toBe(ok);
    expect(h.calls).toEqual(["replay", "shelf"]);
  });

  it("refuses what leaves the shelf below zero", async () => {
    h.units = -1;
    const res = await patch({ qty: 1 });
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({ error: "stock.wouldGoNegative" });
  });
});

describe("a row that is not changed here", () => {
  it.each([
    [{ eventId: "ev1" }, "stock.onTheSheet"],
    [{ kind: "WITHDRAWAL" }, "stock.onTheBoardTab"],
    [{ kind: "COUNT" }, "stock.recountInstead"],
    [{ kind: "CORRECTION" }, "stock.recountInstead"],
  ])("is refused: %o", async (over, error) => {
    h.entry = row(over);
    const res = await patch({ qty: 1 });
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({ error });
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("a row of a move between two places", () => {
  const back = row({ kind: "RETURN", units: 6, batchId: "b1", placeId: "fridge" });
  const out = row({ id: "e2", kind: "ISSUE", units: -6, batchId: "b1", placeId: "bar" });
  beforeEach(() => {
    h.entry = back;
    h.batch = [back, out];
  });

  it("is corrected together with its other end", async () => {
    expect((await patch({ qty: 4 })).status).toBe(204);
    expect(h.update.mock.calls.map(([{ where, data }]) => [where.id, data.units])).toEqual([
      ["e1", 4],
      ["e2", -4],
    ]);
    expect(h.change).toHaveBeenCalledTimes(2);
  });

  it("keeps the signs right when the other end is the one opened", async () => {
    h.entry = out;
    await patch({ qty: 4 });
    expect(h.update.mock.calls.map(([{ data }]) => data.units)).toEqual([4, -4]);
  });

  it("is removed together with its other end", async () => {
    expect((await remove()).status).toBe(204);
    expect(h.remove.mock.calls.map(([{ where }]) => where.id)).toEqual(["e1", "e2"]);
  });

  it("is refused when a place would have returned more than it took", async () => {
    // On the shelf's side: positive is returned beyond what was taken.
    h.taken = [{ placeId: "bar", productId: "p1", units: 2n }];
    for (const act of [() => patch({ qty: 4 }), remove]) {
      const res = await act();
      expect(res.status).toBe(422);
      await expect(res.json()).resolves.toMatchObject({ error: "stock.moveReturnedSince" });
    }
  });
});
