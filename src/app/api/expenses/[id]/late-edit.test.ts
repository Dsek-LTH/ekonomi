import { beforeEach, expect, it, vi } from "vitest";

// An edit judged on a draft that was sent in before it landed: refused, with nothing written.
const h = vi.hoisted(() => ({ write: vi.fn(), deleteObject: vi.fn(), stale: true }));

const expense = {
  id: "e1",
  reference: 1,
  submitterId: "u1",
  status: "DRAFT",
  title: "Kaffe",
  paymentType: "PRIVATE",
  purchaseDate: null,
  grossAmount: 10000,
  odometerStart: null,
  odometerEnd: null,
  journeyStops: [],
  matchedTransactionId: null,
  deadlineWaivedAt: null,
  allocations: [],
  submittedAt: null,
};

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u1",
  loadUser: async () => ({
    name: "Ludde",
    email: "l@dsek.se",
    studentId: "lu1234ab-s",
    roles: ["ORDINARIE"],
    capabilities: [],
  }),
}));
vi.mock("@/lib/api/expense-access", async (actual) => ({
  ...(await actual<typeof import("@/lib/api/expense-access")>()),
  denyExpenseView: async () => null,
}));
vi.mock("@/lib/server/storage", () => ({ deleteObject: h.deleteObject }));
vi.mock("@/lib/server/notify", () => ({ notify: h.write, deliverSoon: () => {} }));
vi.mock("@/lib/server/db", () => {
  const tx = {
    expense: { updateMany: async () => ({ count: h.stale ? 0 : 1 }) },
    receipt: { delete: h.write },
    expenseEvent: { create: h.write },
    expenseCostAllocation: { deleteMany: h.write, createMany: h.write },
  };
  return {
    prisma: {
      expense: { findUnique: async () => expense },
      receipt: { findUnique: async () => ({ id: "r1", objectKey: "k", expense }) },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});

const { PATCH } = await import("./route");
const receipt = await import("@/app/api/receipts/[id]/route");

const edit = () =>
  PATCH(
    new Request("http://test", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Te" }),
    }),
    { params: Promise.resolve({ id: "e1" }) },
  );
const removeReceipt = () =>
  receipt.DELETE(new Request("http://test"), { params: Promise.resolve({ id: "r1" }) });

beforeEach(() => {
  h.write.mockReset();
  h.deleteObject.mockReset();
  h.stale = true;
});

it.each([
  ["an edit", edit],
  ["removing a receipt", removeReceipt],
])("refuses %s", async (_, act) => {
  const res = await act();
  expect(res.status).toBe(409);
  expect((await res.json()).error).toBe("expense.changedMeanwhile");
  expect(h.write).not.toHaveBeenCalled();
  expect(h.deleteObject).not.toHaveBeenCalled();
});

it("lets both through while it is still a draft", async () => {
  h.stale = false;
  expect((await edit()).status).toBe(200);
  expect((await removeReceipt()).status).toBe(204);
  expect(h.deleteObject).toHaveBeenCalledWith("k");
});

it("answers that storage refused, so the row is kept", async () => {
  h.stale = false;
  h.deleteObject.mockRejectedValue(new Error("down"));
  const res = await removeReceipt();
  expect(res.status).toBe(503);
  expect((await res.json()).error).toBe("receipt.deleteStorageFailed");
});
