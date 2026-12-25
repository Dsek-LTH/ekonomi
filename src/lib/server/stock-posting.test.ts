import { beforeEach, expect, it, vi } from "vitest";

// Settling a stock voucher whose outcome is unknown: found in Fortnox it takes the number, otherwise it goes.
const h = vi.hoisted(() => ({
  voucher: {} as Record<string, unknown>,
  inFortnox: [] as { series: string; number: number; date: string; description: string }[],
  recorded: vi.fn(),
  dropped: vi.fn(),
}));

vi.mock("@/lib/data/stock-settings", () => ({
  getStockSettings: async () => ({ voucherSeries: "L" }),
}));
vi.mock("@/lib/fortnox", () => ({
  getServiceToken: async () => "service",
  listFinancialYears: async () => [],
  financialYearsFor: () => [],
  listVouchers: async () => h.inFortnox,
}));
vi.mock("@/lib/server/db", () => ({
  prisma: {
    stockVoucher: {
      findUnique: async () => h.voucher,
      update: async () => {},
      deleteMany: h.dropped,
    },
    verification: { update: h.recorded },
    $transaction: async (writes: Promise<unknown>[]) => Promise.all(writes),
  },
}));

const { resolveStockVoucher } = await import("./stock-posting");

const text = "Lager Café t.o.m. 2026-12-20";
const at = new Date("2026-12-20T12:00:00Z");

beforeEach(() => {
  h.voucher = {
    id: "v1",
    stockId: "cafe",
    date: new Date("2026-12-20"),
    exportClaimState: "UNCERTAIN",
    exportClaimedAt: at,
    exportClaimedBy: { name: "Maja" },
    verification: { id: "ver1", description: text },
  };
  h.inFortnox = [];
  h.recorded.mockReset();
  h.dropped.mockReset();
});

it("finds the voucher in the series it was sent in, though another is set now", async () => {
  h.inFortnox = [{ series: "A", number: 12, date: "2026-12-20", description: text }];
  expect(await resolveStockVoucher("v1")).toMatchObject({ ok: true, label: "A-12" });
  expect(h.recorded).toHaveBeenCalled();
  expect(h.dropped).not.toHaveBeenCalled();
});

it("drops one that is not there, as it was read", async () => {
  expect(await resolveStockVoucher("v1")).toMatchObject({ released: true, date: "2026-12-20" });
  expect(h.dropped).toHaveBeenCalledWith({
    where: { id: "v1", exportClaimState: "UNCERTAIN", exportClaimedAt: at },
  });
});

it("leaves one alone while it is being sent", async () => {
  Object.assign(h.voucher, { exportClaimState: "SENT", exportClaimedAt: new Date() });
  expect(await resolveStockVoucher("v1")).toMatchObject({
    ok: false,
    error: "stockVoucher.inProgress",
  });
  expect(h.dropped).not.toHaveBeenCalled();
});
