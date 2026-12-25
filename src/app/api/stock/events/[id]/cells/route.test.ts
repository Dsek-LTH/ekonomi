import { beforeEach, expect, it, vi } from "vitest";

// A database of two rows' worth, whose transaction keeps its writes only if the callback does not throw.
const h = vi.hoisted(() => ({ saved: [] as string[], replay: vi.fn(async () => 0) }));

vi.mock("@/lib/server/current-user", () => ({}));
vi.mock("@/lib/api/stock-gate", () => ({
  gateEvent: async () => ({ ok: true, stock: "alcohol", actor: { id: "u1" } }),
}));
vi.mock("@/lib/server/stock-replay", () => ({ replayProduct: h.replay }));
vi.mock("@/lib/server/stock-state", async (original) => ({
  ...(await original<object>()),
  heldOnHandMany: async () =>
    new Map(["p1", "p2"].map((id) => [id, { units: 10, open: {}, valueOre: 0 }])),
}));
vi.mock("@/lib/server/db", () => ({
  prisma: {
    stockProduct: {
      findMany: async () =>
        ["p1", "p2"].map((id) => ({ id, kind: "UNIT", volumeMl: 330, costPriceOre: 1000 })),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const writes: string[] = [];
      const result = await fn({
        stockEntry: {
          findMany: async () => [],
          create: async ({ data }: { data: { productId: string } }) => {
            writes.push(data.productId);
            return { id: `e-${data.productId}` };
          },
        },
        stockChange: { create: async () => {} },
      });
      h.saved.push(...writes);
      return result;
    },
  },
}));

const { POST } = await import("./route");

const cell = (productId: string, qty: number, expected = 0) => ({
  productId,
  kind: "CHECKOUT",
  level: 0,
  qty,
  expected,
});
const save = (cells: object[]) =>
  POST(
    new Request("http://test/cells", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ occurredAt: "2026-12-24", cells }),
    }),
    { params: Promise.resolve({ id: "ev1" }) },
  );

beforeEach(() => {
  h.saved.length = 0;
  h.replay.mockClear();
});

it("saves every cell and replays its product", async () => {
  const res = await save([cell("p1", 3), cell("p2", 4)]);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ written: 2 });
  expect(h.saved).toEqual(["p1", "p2"]);
  expect(h.replay).toHaveBeenCalledTimes(2);
});

it("saves nothing when a later cell takes more than there is", async () => {
  const res = await save([cell("p1", 3), cell("p2", 11)]);
  expect(res.status).toBe(422);
  expect(await res.json()).toMatchObject({ error: "stock.notThatManySealed" });
  expect(h.saved).toEqual([]);
});

it("saves nothing when a cell has moved, and says what it holds", async () => {
  const res = await save([cell("p1", 3), cell("p2", 4, 2)]);
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({
    error: "stock.cellMoved",
    conflicts: [{ productId: "p2", kind: "CHECKOUT", level: 0, actual: 0 }],
  });
  expect(h.saved).toEqual([]);
});
