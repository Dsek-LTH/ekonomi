import { beforeEach, describe, expect, it, vi } from "vitest";

// The database answers with an account's name only when the query asks for it, as Prisma does.
const h = vi.hoisted(() => ({ sheetGone: false }));

vi.mock("@/lib/budget/access", () => ({ allowBudgetWrite: async () => ({ ok: true }) }));
// Imported by `fail`'s module, and it brings the whole sign-in with it.
vi.mock("@/lib/server/current-user", () => ({}));

type Read = { include?: { accounts?: { include?: { account?: unknown } } } };

const tx = {
  $executeRaw: async () => 0,
  budgetLineItem: {
    findFirst: async () => null,
    createManyAndReturn: async () => [{ id: "copy" }],
    update: vi.fn(),
  },
};

vi.mock("@/lib/server/db", () => ({
  prisma: {
    budgetCostCenter: {
      findUnique: async ({ include }: Read) => {
        if (!include) return { id: "cc1", budgetId: "b1" };
        if (h.sheetGone) return null;
        const account = { id: "a1", accountCode: "5010", lineItems: [], comments: [] };
        return {
          id: "cc1",
          accounts: [
            include.accounts?.include?.account
              ? { ...account, account: { name: "Lokalhyra" } }
              : account,
          ],
        };
      },
    },
    budgetLineItem: {
      findMany: async () => [
        {
          id: "l1",
          description: "Hyra",
          expression: "100",
          quantity: null,
          unitPrice: null,
          values: {},
        },
      ],
    },
    budgetAccount: {
      findMany: async () => [],
      findUnique: async () => ({ budgetCostCenterId: "cc1" }),
    },
    $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx),
  },
}));

const { POST } = await import("./route");

const paste = () =>
  POST(
    new Request("http://test/api/budgets/b1/cost-centers/cc1/paste", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: "a1", lineItemIds: ["l1"] }),
    }),
    { params: Promise.resolve({ id: "b1", ccid: "cc1" }) },
  );

beforeEach(() => {
  h.sheetGone = false;
});

describe("POST /api/budgets/[id]/cost-centers/[ccid]/paste", () => {
  it("names every account, since the sheet replaces its own with the answer", async () => {
    const res = await paste();
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toEqual({
      id: "cc1",
      accounts: [
        { id: "a1", accountCode: "5010", accountName: "Lokalhyra", lineItems: [], comments: [] },
      ],
      pasted: { overwritten: [], created: ["copy"] },
    });
  });

  it("answers 404 when the sheet was removed meanwhile", async () => {
    h.sheetGone = true;
    expect((await paste()).status).toBe(404);
  });
});
