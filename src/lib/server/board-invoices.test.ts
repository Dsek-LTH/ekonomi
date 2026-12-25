import { beforeEach, describe, expect, it, vi } from "vitest";

// A board invoice must never be made twice in Fortnox. The database here keeps one invoice row.
const h = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  find: vi.fn(),
  create: vi.fn(),
  lineChanges: vi.fn(),
  recordFails: false,
}));

vi.mock("@/lib/data/board", () => ({ getBoardWithdrawals: async () => [], BOARD_STOCK: "cafe" }));
vi.mock("@/lib/data/stock-settings", () => ({ getStockSettings: async () => ({}) }));
vi.mock("@/lib/fortnox", () => ({
  getServiceToken: async () => "service",
  findCustomerInvoice: h.find,
  createCustomerInvoice: h.create,
  refusedByFortnox: (e: unknown) => (e as { refused?: boolean }).refused === true,
}));
vi.mock("@/lib/server/db", () => {
  const read = async () => ({
    ...h.row,
    customer: { fortnoxCustomerNumber: null },
    lines: [],
  });
  return {
    prisma: {
      customerInvoice: {
        findFirst: read,
        findUniqueOrThrow: read,
        update: async ({ data }: { data: Record<string, unknown> }) => {
          if (h.recordFails && data.fortnoxDocumentNumber) throw new Error("database gone");
          Object.assign(h.row, data);
        },
        updateMany: async (a: { where: Record<string, unknown>; data: object }) => {
          const hit = Object.entries(a.where).every(([k, v]) => h.row[k] === v);
          if (hit) Object.assign(h.row, a.data);
          return { count: hit ? 1 : 0 };
        },
      },
      customerInvoiceLine: { updateMany: h.lineChanges },
      user: { update: async () => {} },
      $transaction: async (writes: Promise<unknown>[]) => Promise.all(writes),
    },
  };
});

const { resendBoardInvoice } = await import("./board-invoices");
const send = (changes = {}) => resendBoardInvoice("inv1", "u1", "token", changes);

beforeEach(() => {
  h.row = {
    id: "inv1",
    customerId: "member",
    invoiceDate: new Date("2026-12-24"),
    fortnoxDocumentNumber: null,
    fortnoxCustomerNumber: "7",
    exportClaimState: null,
    exportClaimedAt: null,
  };
  h.recordFails = false;
  h.find.mockReset().mockResolvedValue(null);
  h.create.mockReset().mockResolvedValue("1001");
  h.lineChanges.mockReset();
});

describe("sending a board invoice", () => {
  it("makes it once when two press at the same moment", async () => {
    const both = await Promise.allSettled([send(), send()]);
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("refuses, changes and all, while another is sending it", async () => {
    Object.assign(h.row, { exportClaimState: "SENT", exportClaimedAt: new Date() });
    await expect(send({ account: "3010" })).rejects.toThrow("board.sendInProgress");
    expect(h.lineChanges).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });

  it("looks at the customer it was sent to when the first run died, whoever is picked now", async () => {
    Object.assign(h.row, {
      exportClaimState: "SENT",
      exportClaimedAt: new Date(Date.now() - 11 * 60_000),
    });
    h.find.mockResolvedValue("1000");
    expect(await send({ customerNumber: "8" })).toBe("1000");
    expect(h.find).toHaveBeenCalledWith("service", "7", "inv1");
    expect(h.create).not.toHaveBeenCalled();
  });

  it("is flagged when it was made and could not be written down", async () => {
    h.recordFails = true;
    await expect(send()).rejects.toThrow("database gone");
    expect(h.row.exportClaimState).toBe("UNCERTAIN");
  });
});
