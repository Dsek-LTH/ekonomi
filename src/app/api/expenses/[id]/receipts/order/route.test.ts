import { beforeEach, describe, expect, it, vi } from "vitest";

// The order list has to be all documents, once each, or the merged PDF comes out shuffled.

const h = vi.hoisted(() => ({
  expense: null as null | { id: string; status: string; receipts: { id: string }[] },
  canEdit: true,
  update: vi.fn(),
  hold: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u1",
  loadUser: async () => ({
    name: "Funktionär",
    email: "f@dsek.se",
    studentId: "lu1234ab-s",
    roles: ["ORDINARIE"],
    capabilities: [],
  }),
}));

vi.mock("@/lib/api/expense-access", async (actual) => ({
  ...(await actual<typeof import("@/lib/api/expense-access")>()),
  denyExpenseView: async () => null,
  canEditExpense: () => h.canEdit,
}));

vi.mock("@/lib/server/db", () => ({
  prisma: {
    expense: { findUnique: vi.fn(async () => h.expense) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      h.transaction();
      return fn({ expense: { updateMany: h.hold }, receipt: { update: h.update } });
    },
  },
}));

const { PUT } = await import("./route");

const put = (ids: string[]) =>
  PUT(
    new Request("http://test/api/expenses/e1/receipts/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    }),
    { params: Promise.resolve({ id: "e1" }) },
  );

beforeEach(() => {
  h.expense = { id: "e1", status: "DRAFT", receipts: [{ id: "a" }, { id: "b" }, { id: "c" }] };
  h.canEdit = true;
  h.update.mockClear();
  h.hold.mockReset().mockResolvedValue({ count: 1 });
  h.transaction.mockClear();
});

describe("PUT /api/expenses/:id/receipts/order", () => {
  it("numbers the documents in the order given", async () => {
    const res = await put(["c", "a", "b"]);
    expect(res.status).toBe(204);
    expect(h.update.mock.calls.map(([a]) => a)).toEqual([
      { where: { id: "c" }, data: { position: 0 } },
      { where: { id: "a" }, data: { position: 1 } },
      { where: { id: "b" }, data: { position: 2 } },
    ]);
  });

  it.each([
    ["one missing", ["a", "b"]],
    ["one twice", ["a", "b", "b"]],
    ["one not this utlägg's", ["a", "b", "x"]],
  ])("refuses a list with %s", async (_, ids) => {
    const res = await put(ids);
    expect(res.status).toBe(422);
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it("refuses once the utlägg can no longer be edited", async () => {
    h.expense!.status = "BOOKED";
    const res = await put(["a", "b", "c"]);
    expect(res.status).toBe(409);
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it("is a 409 when it was sent in after it was read", async () => {
    h.hold.mockResolvedValue({ count: 0 });
    const res = await put(["c", "a", "b"]);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("expense.changedMeanwhile");
    expect(h.hold.mock.calls[0][0].where).toEqual({ id: "e1", status: "DRAFT" });
    expect(h.update).not.toHaveBeenCalled();
  });

  it("refuses someone who may not edit it", async () => {
    h.canEdit = false;
    const res = await put(["a", "b", "c"]);
    expect(res.status).toBe(403);
  });
});
