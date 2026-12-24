import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  capabilities: ["BOARD_TAB"] as string[],
  products: [] as { id: string; name: string; costPriceOre: number | null }[],
  issue: vi.fn(),
  createMany: vi.fn(),
  events: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u4",
  loadUser: async () => ({
    name: "Maja Holm",
    email: "m@dsek.se",
    studentId: "ma3456ho-s",
    roles: [],
    capabilities: h.capabilities,
  }),
}));

vi.mock("@/lib/server/db", () => ({
  prisma: {
    user: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id }) },
    stockProduct: { findMany: async () => h.products },
  },
}));
vi.mock("@/lib/server/stock-issue", () => ({ issueBatch: h.issue }));
vi.mock("@/lib/server/tx", () => ({
  bulkTransaction: (run: (tx: unknown) => unknown) =>
    run({
      boardWithdrawal: { createMany: h.createMany },
      boardEvent: { createMany: h.events },
    }),
}));

const { POST } = await import("./route");

const post = (extra: Record<string, unknown> = {}) =>
  POST(
    new Request("http://test/api/board/withdrawals", {
      method: "POST",
      body: JSON.stringify({
        batchId: "3b241101-e2bb-4255-8caf-4136c566a962",
        occurredAt: "2026-01-02",
        lines: [{ productId: "p1", qty: 2 }],
        ...extra,
      }),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.capabilities = ["BOARD_TAB"];
  h.products = [{ id: "p1", name: "Cola", costPriceOre: 850 }];
  h.issue.mockResolvedValue({ ok: true, entries: [{ id: "e1", productId: "p1", units: 2 }] });
});

describe("POST /api/board/withdrawals", () => {
  it("charges the product's cost price, and remembers it", async () => {
    expect((await post()).status).toBe(201);
    expect(h.createMany).toHaveBeenCalledWith({
      data: [{ entryId: "e1", memberId: "u4", qty: 2, unitPriceOre: 850, loggedById: "u4" }],
    });
  });

  it("refuses a product without a price, or one from another stock", async () => {
    for (const products of [
      [{ id: "p1", name: "Cola", costPriceOre: null }],
      [{ id: "p1", name: "Cola", costPriceOre: 0 }],
      [],
    ]) {
      h.products = products;
      expect((await post()).status).toBe(422);
    }
    expect(h.issue).not.toHaveBeenCalled();
  });

  it("lets only the treasury log for somebody else", async () => {
    expect((await post({ memberId: "u9" })).status).toBe(403);
    h.capabilities = ["BOOKKEEPING"];
    expect((await post({ memberId: "u9" })).status).toBe(201);
    expect(h.createMany.mock.calls[0][0].data[0]).toMatchObject({
      memberId: "u9",
      loggedById: "u4",
    });
    // The log names both: whose tab, and who wrote on it.
    expect(h.events.mock.calls[0][0].data).toEqual([
      {
        kind: "LOGGED",
        memberId: "u9",
        actorId: "u4",
        productName: "Cola",
        qty: 2,
        unitPriceOre: 850,
        takenOn: new Date("2026-01-02"),
      },
    ]);
  });
});
