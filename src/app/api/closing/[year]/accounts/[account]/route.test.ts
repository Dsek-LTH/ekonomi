import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  capabilities: ["BOOKKEEPING"] as string[],
  balance: { closing: 123450 } as { closing: number } | null,
  upsert: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u4",
  loadUser: async () => ({
    name: "Maja Holm",
    email: "m@dsek.se",
    studentId: "ma3456ho-s",
    roles: ["SKATTMASTARE"],
    capabilities: h.capabilities,
  }),
}));

vi.mock("@/lib/server/db", () => ({
  prisma: {
    ledgerAccountBalance: {
      findUnique: async () => h.balance,
      findFirst: async () => h.balance,
    },
    accountReconciliation: { upsert: h.upsert },
  },
}));

const { PUT } = await import("./route");

const put = (body: unknown) =>
  PUT(
    new Request("http://test/api/closing/1/accounts/1930", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ year: "1", account: "1930" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.capabilities = ["BOOKKEEPING"];
  h.balance = { closing: 123450 };
  h.upsert.mockResolvedValue({});
});

describe("PUT /api/closing/[year]/accounts/[account]", () => {
  it("remembers the balance it was marked at", async () => {
    expect((await put({ note: "", balance: 1234.5 })).status).toBeLessThan(300);
    const arg = h.upsert.mock.calls[0][0];
    expect(arg.create).toMatchObject({ balanceOre: 123450, reconciledById: "u4" });
    expect(arg.update).toMatchObject({ balanceOre: 123450 });
  });

  it("refuses a balance that is no longer the ledger's", async () => {
    expect((await put({ note: "", balance: 1000 })).status).toBe(409);
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it("is not for a revisor", async () => {
    h.capabilities = ["AUDIT_REVIEW"];
    expect((await put({ note: "", balance: 1234.5 })).status).toBe(403);
    expect(h.upsert).not.toHaveBeenCalled();
  });
});
