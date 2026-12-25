import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ log: vi.fn(), levels: vi.fn() }));

vi.mock("@/lib/server/stock-page", () => ({
  requireStockPage: async () => ({ user: { capabilities: [] }, stock: "alcohol" }),
}));
vi.mock("@/lib/data/stock", () => ({
  getStockLog: h.log,
  getStockLevels: h.levels,
  getStockProducts: async () => [],
  getStockPlaces: async () => [],
  getExpiryChecks: async () => null,
}));
vi.mock("@/lib/server/page-title", () => ({ titled: () => async () => ({}) }));
vi.mock("./stock-client", () => ({ default: () => null }));
vi.mock("./history/log-client", () => ({ default: () => null }));

const { default: StockPage } = await import("./page");
const { default: StockHistoryPage } = await import("./history/page");

const params = Promise.resolve({ stock: "alcohol" });

beforeEach(() => {
  h.log.mockReset().mockResolvedValue([]);
  h.levels.mockReset().mockResolvedValue([]);
});

// Such a date has the right shape, so it reached the query: an Invalid Date, or a day in the next month.
describe("a date in the address that does not exist", () => {
  it.each(["2026-13-01", "2026-02-30"])("is no filter on the log: %s", async (date) => {
    await StockHistoryPage({ params, searchParams: Promise.resolve({ from: date, to: date }) });
    expect(h.log).toHaveBeenCalledWith(expect.objectContaining({ from: undefined, to: undefined }));
  });

  it.each(["2026-13-01", "2026-02-30"])("shows the stock as it is now: %s", async (date) => {
    await StockPage({ params, searchParams: Promise.resolve({ date }) });
    expect(h.levels).toHaveBeenCalledWith("alcohol", undefined);
  });

  it("is told apart from one that does", async () => {
    await StockHistoryPage({
      params,
      searchParams: Promise.resolve({ from: "2026-02-28", to: "2026-03-01" }),
    });
    expect(h.log).toHaveBeenCalledWith(
      expect.objectContaining({ from: "2026-02-28", to: "2026-03-01" }),
    );
    await StockPage({ params, searchParams: Promise.resolve({ date: "2026-02-28" }) });
    expect(h.levels).toHaveBeenLastCalledWith("alcohol", "2026-02-28");
  });
});
