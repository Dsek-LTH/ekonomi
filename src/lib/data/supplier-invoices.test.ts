import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ assigneeId: "me" }));

type Read = { select: Record<string, unknown> };

// Answers with the selected columns only, as Prisma does: a column nobody asked for is not there.
vi.mock("@/lib/server/db", () => ({
  prisma: {
    supplierInvoice: {
      findMany: async ({ select }: Read) => {
        const row: Record<string, unknown> = {
          id: "i1",
          status: "ASSIGNED",
          resultUnitId: null,
          assigneeId: h.assigneeId,
          reference: "LEV26-0001",
          supplierName: "Tryckeriet",
          description: null,
          amount: 10000,
          dueDate: new Date("2026-10-01T00:00:00Z"),
          createdAt: new Date("2026-09-20T10:00:00Z"),
          resultUnit: null,
          allocations: [],
          events: [],
        };
        return [Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]))];
      },
    },
    supplierInvoiceDocument: { count: async () => 0 },
    bankTransaction: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/server/result-units", () => ({
  getPrefixes: async () => [],
  ownedResultUnits: async () => ({ names: [], prefixes: [] }),
  resultUnitNameForCode: () => null,
  costCentreWhereForPrefixes: () => ({}),
}));

const { getInvoiceWaiting } = await import("./supplier-invoices");
const { getTodos } = await import("./todo");

const viewer = { id: "me", roles: [], capabilities: ["ATTEST_VIEW" as const] };

beforeEach(() => {
  h.assigneeId = "me";
});

// Triage gives a new faktura to a person, with no result unit.
describe("a faktura sent to the reader to fördela", () => {
  it("is counted as waiting on them", async () => {
    expect(await getInvoiceWaiting(viewer)).toEqual({ total: 1, byTab: { attest: 1 } });
  });

  it("is on their to-do list, and not overdue elsewhere", async () => {
    const { items, groups } = await getTodos(viewer, [], "2026-10-15");
    expect(items.map((i) => [i.kind, i.id])).toEqual([["allocateInvoice", "i1"]]);
    expect(groups).toEqual([]);
  });

  it("waits on nobody else", async () => {
    h.assigneeId = "somebody";
    expect((await getInvoiceWaiting(viewer)).total).toBe(0);
    expect((await getTodos(viewer, [], "2026-10-15")).items).toEqual([]);
  });
});
