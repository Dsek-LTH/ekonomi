import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u1",
  loadUser: async () => ({ name: "Skattmästaren", roles: [], capabilities: ["BOOKKEEPING_VIEW"] }),
}));
vi.mock("@/lib/data/expenses", () => ({
  getExpenseReceiptsForList: async () => ({ expenses: [], truncated: false }),
}));
vi.mock("@/lib/server/fiscal-year", () => ({
  getFiscalYear: async () => null,
  fiscalYearWhere: () => undefined,
}));
vi.mock("@/lib/server/storage", () => ({ getObjectBuffer: async () => null }));

const { GET } = await import("./route");

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/expenses/receipts", () => {
  it("is named after the day it is in Sweden, also just after midnight", async () => {
    vi.useFakeTimers({ now: new Date("2026-06-30T22:30:00Z"), toFake: ["Date"] });
    const res = await GET(new Request("http://test/api/expenses/receipts"));
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="kvitton-2026-07-01.zip"',
    );
  });
});
