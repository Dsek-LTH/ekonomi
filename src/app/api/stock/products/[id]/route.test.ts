import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ owed: 0, where: null as unknown, deleted: [] as string[] }));

vi.mock("@/lib/server/current-user", () => ({}));
vi.mock("@/lib/api/stock-gate", () => ({
  gateProduct: async () => ({ ok: true, stock: "cafe", actor: { id: "u1" } }),
}));
vi.mock("@/lib/server/db", () => {
  const tx = {
    boardWithdrawal: {
      count: async ({ where }: { where: unknown }) => {
        h.where = where;
        return h.owed;
      },
    },
    stockEntry: {
      updateMany: async () => {},
      deleteMany: async () => (h.deleted.push("entries"), { count: 7 }),
    },
    stockChange: { deleteMany: async () => {} },
    stockProduct: { delete: async () => void h.deleted.push("product") },
  };
  return { prisma: { $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } };
});

const { DELETE } = await import("./route");
const remove = () =>
  DELETE(new Request("http://test", { method: "DELETE" }), {
    params: Promise.resolve({ id: "p1" }),
  });

beforeEach(() => {
  h.owed = 0;
  h.deleted.length = 0;
});

it("refuses a product with withdrawals still to invoice", async () => {
  h.owed = 2;
  const res = await remove();
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({
    error: "stock.withdrawalsOpen",
    errorValues: { count: 2 },
  });
  expect(h.deleted).toEqual([]);
  expect(h.where).toEqual({ entry: { productId: "p1" }, invoiceLineId: null });
});

it("deletes a product nobody owes for", async () => {
  const res = await remove();
  expect(await res.json()).toEqual({ entries: 7 });
  expect(h.deleted).toEqual(["entries", "product"]);
});
