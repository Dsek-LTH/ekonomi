import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  /** The cost centres the budget has. */
  sheets: [] as string[],
  create: vi.fn(),
}));

vi.mock("@/lib/budget/access", () => ({ allowBudgetWrite: async () => ({ ok: true }) }));
// Imported by `fail`'s module, and it brings the whole sign-in with it.
vi.mock("@/lib/server/current-user", () => ({}));

const tx = {
  $executeRaw: async () => 0,
  budgetCostCenter: {
    findFirst: async ({ where }: { where: { costCenterId?: string } }) =>
      where.costCenterId === undefined || h.sheets.includes(where.costCenterId)
        ? { id: "s1", sortOrder: 3 }
        : null,
    create: h.create,
  },
};

vi.mock("@/lib/server/db", () => ({
  prisma: { $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) },
}));

const { POST } = await import("./route");

const add = (costCenterId: string) =>
  POST(
    new Request("http://test/api/budgets/b1/cost-centers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ costCenterId }),
    }),
    { params: Promise.resolve({ id: "b1" }) },
  );

beforeEach(() => {
  h.sheets = ["k1"];
  // The table's unique pair, as Prisma reports it.
  h.create.mockReset().mockImplementation(async ({ data }: { data: { costCenterId: string } }) => {
    if (h.sheets.includes(data.costCenterId)) {
      throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    }
    return { id: "s2", ...data };
  });
});

describe("POST /api/budgets/[id]/cost-centers", () => {
  it("refuses a cost centre the budget already has, in words", async () => {
    const res = await add("k1");
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: "budget.sheetExists" });
  });

  it("adds another one last", async () => {
    const res = await add("k2");
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({ costCenterId: "k2", sortOrder: 4 });
  });
});
