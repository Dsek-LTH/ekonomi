import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ drop: vi.fn(), remove: vi.fn(), event: vi.fn() }));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u4",
  loadUser: async () => ({
    name: "Maja Holm",
    email: "m@dsek.se",
    studentId: "ma3456ho-s",
    roles: [],
    capabilities: ["BOARD_TAB"],
  }),
}));
vi.mock("@/lib/server/db", () => ({
  prisma: {
    boardWithdrawal: {
      findUnique: async () => ({
        memberId: "u4",
        invoiceLineId: null,
        createdAt: new Date(),
        qty: 2,
        unitPriceOre: 850,
        entry: {
          id: "e1",
          productId: "p1",
          units: -2,
          occurredAt: new Date("2026-11-07"),
          product: { name: "Cola" },
        },
      }),
    },
  },
}));
vi.mock("@/lib/server/stock-issue", () => ({ removeIssueEntry: h.remove }));
vi.mock("@/lib/server/tx", () => ({
  bulkTransaction: (run: (tx: unknown) => unknown) =>
    run({ boardWithdrawal: { deleteMany: h.drop }, boardEvent: { create: h.event } }),
}));

const { DELETE } = await import("./route");
const remove = () =>
  DELETE(new Request("http://test/api/board/withdrawals/w1", { method: "DELETE" }), {
    params: Promise.resolve({ id: "w1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.drop.mockResolvedValue({ count: 1 });
});

describe("DELETE /api/board/withdrawals/[id]", () => {
  it("puts the goods back and says so on the log", async () => {
    expect((await remove()).status).toBe(204);
    expect(h.drop).toHaveBeenCalledWith({ where: { id: "w1", invoiceLineId: null } });
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.event).toHaveBeenCalledTimes(1);
  });

  it("puts nothing back when an invoice took it in the meantime", async () => {
    h.drop.mockResolvedValue({ count: 0 });
    const res = await remove();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("board.alreadyInvoiced");
    expect(h.remove).not.toHaveBeenCalled();
  });
});
