import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  report: {} as Record<string, unknown>,
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
  dropVoucher: vi.fn(),
  dropFile: vi.fn(),
}));

vi.mock("@/lib/server/db", () => {
  const incomeReport = {
    findUnique: async () => h.report,
    updateMany: h.updateMany,
    deleteMany: h.deleteMany,
  };
  const tx = { incomeReport, verification: { deleteMany: h.dropVoucher } };
  return {
    prisma: { ...tx, $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) },
  };
});
vi.mock("@/lib/server/storage", () => ({ deleteObjectBestEffort: h.dropFile }));
vi.mock("@/lib/api/guard", () => ({ fail: () => null }));

const { reopenIncomeReport, deleteIncomeReport } = await import("./lifecycle");

beforeEach(() => {
  h.report = {
    id: "r1",
    status: "BOOKED",
    source: "ZETTLE",
    resultUnitId: null,
    documentKey: "doc",
    exportClaimState: null,
    exportClaimedAt: null,
    exportClaimedBy: null,
  };
  h.updateMany.mockReset().mockResolvedValue({ count: 1 });
  h.deleteMany.mockReset().mockResolvedValue({ count: 1 });
  h.dropVoucher.mockReset();
  h.dropFile.mockReset();
});

describe.each([
  ["reopening", () => reopenIncomeReport("r1")],
  ["deleting", () => deleteIncomeReport("r1")],
])("%s an income day", (_, act) => {
  it("goes through when no export holds it", async () => {
    expect(await act()).toEqual({ ok: true });
    expect(h.dropFile).toHaveBeenCalledWith("doc");
  });

  it.each([
    ["exportInProgress", "SENT"],
    ["exportUncertain", "UNCERTAIN"],
  ])("is refused with %s, and touches nothing", async (reason, state) => {
    Object.assign(h.report, {
      exportClaimState: state,
      exportClaimedAt: new Date(),
      exportClaimedBy: { name: "Bokföraren" },
    });
    expect(await act()).toEqual({ ok: false, reason, name: "Bokföraren" });
    for (const f of [h.updateMany, h.deleteMany, h.dropVoucher, h.dropFile]) {
      expect(f).not.toHaveBeenCalled();
    }
  });

  it("stops when an export started after it was read", async () => {
    h.updateMany.mockResolvedValue({ count: 0 });
    h.deleteMany.mockResolvedValue({ count: 0 });
    await expect(act()).rejects.toMatchObject({ code: "income.changedMeanwhile" });
    expect(h.dropVoucher).not.toHaveBeenCalled();
    expect(h.dropFile).not.toHaveBeenCalled();
  });
});
