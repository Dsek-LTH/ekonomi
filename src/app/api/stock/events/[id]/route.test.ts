import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  capabilities: ["ALCOHOL_STOCK_MANAGE"] as string[],
  event: { id: "ev1", stockId: "alcohol" } as { id: string; stockId: string } | null,
  moved: 0,
  update: vi.fn(),
  updateMany: vi.fn(),
  replay: vi.fn(async () => 0),
  assertAllPossible: vi.fn(async () => {}),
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

const tx = {
  stockEvent: { update: h.update },
  stockEntry: {
    updateMany: h.updateMany,
    findMany: async () => [{ productId: "p1" }, { productId: "p2" }],
  },
  stockProduct: {
    findMany: async () => [
      { id: "p1", kind: "UNIT", category: "OL", volumeMl: 330 },
      { id: "p2", kind: "UNIT", category: "OL", volumeMl: 330 },
    ],
  },
};

vi.mock("@/lib/server/db", () => ({
  prisma: {
    stockEvent: { findUnique: async () => h.event },
    costCenter: {
      count: async ({ where }: { where: { id: string } }) => (where.id === "pub" ? 1 : 0),
    },
  },
}));
vi.mock("@/lib/server/tx", async (original) => ({
  ...(await original<typeof import("@/lib/server/tx")>()),
  bulkTransaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
}));
vi.mock("@/lib/server/stock-replay", () => ({ replayProduct: h.replay }));
vi.mock("@/lib/server/stock-state", () => ({ assertAllPossible: h.assertAllPossible }));

const { PATCH } = await import("./route");
const { Refusal } = await import("@/lib/server/tx");

const patch = (body: Record<string, unknown>) =>
  PATCH(
    new Request("http://test/api/stock/events/ev1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "ev1" }) },
  );

beforeEach(() => {
  h.capabilities = ["ALCOHOL_STOCK_MANAGE"];
  h.event = { id: "ev1", stockId: "alcohol" };
  h.moved = 0;
  h.update
    .mockReset()
    .mockImplementation(async ({ data }: { data: { name: string; date: Date } }) => ({
      id: "ev1",
      name: data.name,
      date: data.date,
    }));
  h.updateMany.mockReset().mockImplementation(async () => ({ count: h.moved }));
  h.replay.mockClear();
  h.assertAllPossible.mockReset().mockResolvedValue(undefined);
});

describe("PATCH /api/stock/events/[id]", () => {
  it("moves the night's rows to the new date and replays every product it touched", async () => {
    h.moved = 3;
    const res = await patch({ name: "Fredagspub", date: "2026-03-14" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "ev1", name: "Fredagspub", date: "2026-03-14" });
    expect(h.updateMany).toHaveBeenCalledWith({
      where: { eventId: "ev1", occurredAt: { not: new Date("2026-03-14") } },
      data: { occurredAt: new Date("2026-03-14") },
    });
    expect(h.replay).toHaveBeenCalledTimes(2);
    expect(h.assertAllPossible).toHaveBeenCalledOnce();
  });

  it("replays nothing when no row had to move", async () => {
    const res = await patch({ name: "Fredagspub", date: "2026-03-14" });

    expect(res.status).toBe(200);
    expect(h.update).toHaveBeenCalledOnce();
    expect(h.replay).not.toHaveBeenCalled();
    expect(h.assertAllPossible).not.toHaveBeenCalled();
  });

  it("refuses a move that would leave stock negative", async () => {
    h.moved = 1;
    h.assertAllPossible.mockRejectedValue(new Refusal("stock.wouldGoNegative"));
    const res = await patch({ name: "Fredagspub", date: "2026-03-14" });

    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({ error: "stock.wouldGoNegative" });
  });

  it("does not pass a fault of ours off as a refusal", async () => {
    h.moved = 1;
    h.assertAllPossible.mockRejectedValue(new Error("timeout"));
    await expect(patch({ name: "Fredagspub", date: "2026-03-14" })).rejects.toThrow("timeout");
  });

  it("keeps the cost centre when it is not mentioned, sets it, and clears it with null", async () => {
    const event = { name: "Fredagspub", date: "2026-03-14" };
    await patch(event);
    await patch({ ...event, costCenterId: "pub" });
    await patch({ ...event, costCenterId: null });
    expect(h.update.mock.calls.map(([a]) => a.data.costCenterId)).toEqual([undefined, "pub", null]);
  });

  it("refuses a cost centre that does not exist", async () => {
    const res = await patch({ name: "Fredagspub", date: "2026-03-14", costCenterId: "gone" });
    expect(res.status).toBe(404);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("answers 404 for a night that does not exist", async () => {
    h.event = null;
    const res = await patch({ name: "Fredagspub", date: "2026-03-14" });

    expect(res.status).toBe(404);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("refuses somebody who may only read the stock", async () => {
    h.capabilities = ["ALCOHOL_STOCK_VIEW"];
    const res = await patch({ name: "Fredagspub", date: "2026-03-14" });

    expect(res.status).toBe(403);
    expect(h.update).not.toHaveBeenCalled();
  });

  it("refuses a date that is not a date", async () => {
    const res = await patch({ name: "Fredagspub", date: "fredag" });

    expect(res.status).toBe(422);
    expect(h.update).not.toHaveBeenCalled();
  });
});
