import { beforeEach, describe, expect, it, vi } from "vitest";

// Booking a day: the voucher and its document must say the same, and only one booking may win.

const READ = new Date("2026-11-08T10:00:00.000Z");
const STORED = new Date("2026-11-08T10:00:05.000Z");

const h = vi.hoisted(() => ({
  store: vi.fn(),
  update: vi.fn(),
  createVoucher: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "booker",
  loadUser: async () => ({
    name: "Bokföraren",
    email: "b@dsek.se",
    studentId: "bo1234kk-s",
    roles: ["ORDINARIE"],
    capabilities: ["BOOKKEEPING"],
  }),
}));
vi.mock("@/lib/server/bookkeeping-settings", () => ({
  loadBookkeepingSettings: async () => ({
    zettleClearingAccount: "1686",
    swishClearingAccount: "1687",
  }),
}));
vi.mock("@/lib/income/document", () => ({ storeIncomeDocument: h.store }));
vi.mock("@/lib/server/db", () => ({
  prisma: {
    incomeReport: {
      findUnique: async () => ({
        id: "r1",
        status: "DRAFT",
        source: "ZETTLE",
        resultUnitId: null,
        duplicateOfId: null,
        date: new Date("2026-11-07"),
        total: 2000,
        updatedAt: READ,
        manualVoucher: null,
        manualVoucherBasis: null,
        lines: [
          { kind: "SALE", resultUnitId: "cafe", account: "3000", costCenterId: "cc1", total: 2000 },
        ],
      }),
    },
    account: { findMany: async () => [{ number: "3000", name: "Försäljning" }] },
    costCenter: {
      findMany: async () => [{ id: "cc1", code: "CAFE02", source: "FORTNOX", active: true }],
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        incomeReport: { updateMany: h.update },
        verification: { create: h.createVoucher },
      }),
  },
}));

const { POST } = await import("./route");
const book = () =>
  POST(new Request("http://test/api/income/reports/r1/book", { method: "POST" }), {
    params: Promise.resolve({ id: "r1" }),
  });

beforeEach(() => {
  h.store.mockReset().mockResolvedValue({
    ok: true,
    key: "income/r1/zettle.pdf",
    filename: "zettle.pdf",
    updatedAt: STORED,
  });
  h.update.mockReset().mockResolvedValue({ count: 1 });
  h.createVoucher.mockReset();
});

describe("POST /api/income/reports/[id]/book", () => {
  it("books the day the document was drawn from", async () => {
    expect((await book()).status).toBe(201);
    expect(h.store.mock.calls[0][2]).toEqual(READ);
    expect(h.update.mock.calls[0][0]).toMatchObject({
      where: { id: "r1", status: "DRAFT", updatedAt: STORED },
      data: { status: "BOOKED", documentKey: "income/r1/zettle.pdf", reviewedById: "booker" },
    });
    expect(h.createVoucher).toHaveBeenCalledTimes(1);
  });

  it("answers 409 when the day changed before its document was stored", async () => {
    h.store.mockResolvedValue({ ok: false, reason: "changedMeanwhile" });
    expect((await book()).status).toBe(409);
    expect(h.createVoucher).not.toHaveBeenCalled();
  });

  it("answers 409, and writes no voucher, when a line changed or somebody else booked it", async () => {
    h.update.mockResolvedValue({ count: 0 });
    const res = await book();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("income.changedMeanwhile");
    expect(h.createVoucher).not.toHaveBeenCalled();
  });
});
