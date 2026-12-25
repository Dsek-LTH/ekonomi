import { beforeEach, expect, it, vi } from "vitest";

// The kontering may not change under an export: Fortnox would hold the old one and the app the new.
const h = vi.hoisted(() => ({
  invoice: {} as Record<string, unknown>,
  update: vi.fn(async () => ({ count: 1 })),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "maja",
  loadUser: async () => ({
    name: "Maja",
    email: "m@dsek.se",
    studentId: "ma1234ho-s",
    roles: ["SKATTMASTARE"],
    capabilities: ["BOOKKEEPING"],
  }),
}));
vi.mock("@/lib/server/result-units", () => ({
  ownedResultUnits: async () => ({ names: [], prefixes: [] }),
  getPrefixes: async () => [],
  resultUnitNameForCode: () => null,
  costCentreWhereForPrefixes: () => ({}),
}));
vi.mock("@/lib/server/storage", () => ({ deleteObjectBestEffort: async () => {} }));
vi.mock("@/lib/server/db", () => ({
  prisma: {
    supplierInvoice: {
      findFirst: async () => ({
        id: "inv1",
        status: "BOOKED",
        resultUnitId: "u",
        resultUnit: { name: "Sexmästeriet" },
        ocr: null,
        prefilled: [],
        allocations: [],
        lines: [],
        exportClaimState: null,
        exportClaimedAt: null,
        updatedAt: new Date("2026-12-24T10:00:00Z"),
        _count: { documents: 1 },
        ...h.invoice,
      }),
    },
    supplierInvoiceLine: { findMany: async () => [] },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        supplierInvoice: {
          updateMany: h.update,
          findUniqueOrThrow: async () => ({ updatedAt: new Date() }),
        },
        supplierInvoiceEvent: { findFirst: async () => null, create: async () => {} },
      }),
  },
}));

const { PATCH } = await import("./route");
const patch = () =>
  PATCH(
    new Request("http://test", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ocr: "1234567897" }),
    }),
    { params: Promise.resolve({ id: "inv1" }) },
  );

beforeEach(() => {
  h.invoice = {};
  h.update.mockClear();
});

it.each([
  ["CLAIMED", "supplierInvoice.exportInProgress"],
  ["SENT", "supplierInvoice.exportInProgress"],
  ["UNCERTAIN", "supplierInvoice.exportUncertain"],
])("refuses a change while the export is %s", async (exportClaimState, error) => {
  h.invoice = { exportClaimState, exportClaimedAt: new Date() };
  const res = await patch();
  expect(res.status).toBe(409);
  expect((await res.json()).error).toBe(error);
  expect(h.update).not.toHaveBeenCalled();
});

it("saves on the condition that no export has started since", async () => {
  expect((await patch()).status).toBe(200);
  expect(h.update).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id: "inv1", status: "BOOKED", exportClaimState: null, exportClaimedAt: null },
    }),
  );
});
