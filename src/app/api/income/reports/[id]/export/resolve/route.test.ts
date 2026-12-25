import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  capabilities: [] as string[],
  report: null as Record<string, unknown> | null,
  updateMany: vi.fn(),
  verificationUpdate: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u1",
  loadUser: async () => ({
    name: "Skattmästaren",
    email: "s@dsek.se",
    studentId: "sk1234tm-s",
    roles: ["SKATTMASTARE"],
    capabilities: h.capabilities,
  }),
}));
vi.mock("@/lib/server/db", () => {
  const incomeReport = { findUnique: async () => h.report, updateMany: h.updateMany };
  return {
    prisma: {
      incomeReport,
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ incomeReport, verification: { update: h.verificationUpdate } }),
    },
  };
});
vi.mock("@/lib/fortnox", () => ({}));

const { POST } = await import("./route");

const AT = new Date("2026-10-12T10:00:00Z");
const theLock = { id: "r1", status: "BOOKED", exportClaimState: "UNCERTAIN", exportClaimedAt: AT };
const cleared = { exportClaimedById: null, exportClaimedAt: null, exportClaimState: null };
const resolve = (body: unknown) =>
  POST(
    new Request("http://test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "r1" }) },
  );

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.capabilities = ["BOOKKEEPING", "EXPORT_UNDO"];
  h.report = { ...theLock, exportClaimedBy: { name: "Bokföraren" }, verification: { id: "v1" } };
  h.updateMany.mockReset().mockResolvedValue({ count: 1 });
  h.verificationUpdate.mockReset();
});

describe("POST /api/income/reports/[id]/export/resolve", () => {
  it("records the voucher somebody found", async () => {
    const res = await resolve({ outcome: "exists", series: "b", number: 7 });
    await expect(res.json()).resolves.toMatchObject({ status: "EXPORTED", label: "B-7" });
    expect(h.updateMany).toHaveBeenCalledWith({
      where: theLock,
      data: { status: "EXPORTED", ...cleared },
    });
    expect(h.verificationUpdate.mock.calls[0][0].data).toMatchObject({
      fortnoxSeries: "B",
      fortnoxNumber: 7,
    });
  });

  it("lets go when no voucher was made", async () => {
    expect((await resolve({ outcome: "none", comment: "Sökte i serie B" })).status).toBe(200);
    expect(h.updateMany).toHaveBeenCalledWith({ where: theLock, data: cleared });
    expect(h.verificationUpdate).not.toHaveBeenCalled();
  });

  it("is only for whoever may undo exports", async () => {
    h.capabilities = ["BOOKKEEPING"];
    expect((await resolve({ outcome: "none", comment: "x" })).status).toBe(403);
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it("refuses while the export is running, and when there is nothing to resolve", async () => {
    h.report = { ...h.report, exportClaimState: "SENT", exportClaimedAt: new Date() };
    expect((await (await resolve({ outcome: "none", comment: "x" })).json()).error).toBe(
      "income.exportInProgress",
    );
    h.report = { ...h.report, exportClaimState: null, exportClaimedAt: null };
    expect((await (await resolve({ outcome: "none", comment: "x" })).json()).error).toBe(
      "income.nothingToResolve",
    );
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it("is a 409 when somebody resolved it first", async () => {
    h.updateMany.mockResolvedValue({ count: 0 });
    expect((await resolve({ outcome: "none", comment: "x" })).status).toBe(409);
  });
});
