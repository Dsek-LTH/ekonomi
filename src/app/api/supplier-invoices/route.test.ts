import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  caps: ["INVOICE_TRIAGE"] as string[],
  docs: [] as { id: string; invoiceId: string | null }[],
  created: [] as Record<string, unknown>[],
  moved: [] as { where: unknown; data: unknown }[],
  notified: [] as { kind: string; to: string[] }[],
  plan: vi.fn(),
  offYear: null as Response | null,
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "kassor",
  loadUser: async () => ({
    name: "Kassör",
    email: "k@dsek.se",
    studentId: "x",
    roles: [],
    capabilities: h.caps,
  }),
}));
vi.mock("@/lib/server/db", () => {
  const db = {
    supplierInvoiceDocument: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        h.docs
          .filter((d) => where.id.in.includes(d.id))
          .map((d) => ({ ...d, createdAt: new Date(), uploadedById: "up", inboundMail: null })),
      updateMany: async (args: { where: unknown; data: unknown }) => {
        h.moved.push(args);
        return { count: 1 };
      },
    },
    supplierInvoice: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        h.created.push(data);
        return { id: "inv1", reference: "LEV26-0001", allocations: [] };
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return { prisma: db };
});
vi.mock("@/lib/server/notify", () => ({
  deliverSoon: () => {},
  notify: async (_tx: unknown, kind: string, to: string[]) => {
    h.notified.push({ kind, to });
  },
}));
vi.mock("@/lib/email/content", () => ({ invoiceNotice: () => ({}) }));
vi.mock("@/lib/server/expense-reference", () => ({
  withReferenceRetry: <T>(work: () => Promise<T>) => work(),
  claimInvoiceReference: async () => "LEV26-0001",
}));
vi.mock("@/lib/server/invoice-allocation", () => ({ planAllocation: h.plan }));
vi.mock("@/lib/server/result-units", () => ({
  getPrefixes: async () => [],
  resultUnitForCode: () => ({ resultUnitId: "sex" }),
}));
vi.mock("@/lib/data/supplier-invoices", () => ({
  invoiceViewerOf: async () => ({ capabilities: h.caps }),
  getInvoiceAssignees: async () => [{ id: "elsa", name: "Elsa", units: ["Sexmästeriet"] }],
}));
vi.mock("@/lib/api/fiscal-year", () => ({ denyOutsideFiscalYear: async () => h.offYear }));

const { POST } = await import("./route");
const call = (body: object) =>
  POST(
    new Request("http://test/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const FACTS = { documentIds: ["d1"], amount: 232000, dueDate: "2026-11-24" };

beforeEach(() => {
  h.caps = ["INVOICE_TRIAGE"];
  h.docs = [
    { id: "d1", invoiceId: null },
    { id: "d2", invoiceId: null },
  ];
  h.created = [];
  h.moved = [];
  h.notified = [];
  h.offYear = null;
  h.plan.mockReset();
});

describe("making an invoice of Inkorg documents", () => {
  it("sends it to a person, who is mailed, with the facts triage settled", async () => {
    const res = await call({ ...FACTS, invoiceNumber: "31882", assigneeId: "elsa" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "inv1", status: "ASSIGNED" });
    expect(h.created[0]).toMatchObject({
      status: "ASSIGNED",
      assigneeId: "elsa",
      amount: 232000,
      invoiceNumber: "31882",
      dueDate: new Date("2026-11-24T00:00:00Z"),
    });
    expect(h.notified).toEqual([{ kind: "SUPPLIER_INVOICE_ASSIGNED", to: ["elsa"] }]);
  });

  it("puts every document on it, in the order picked", async () => {
    await call({ ...FACTS, documentIds: ["d2", "d1"], assigneeId: "elsa" });
    expect(h.moved.map((m) => m.data)).toEqual([
      expect.objectContaining({ invoiceId: "inv1", position: 0 }),
      expect.objectContaining({ invoiceId: "inv1", position: 1 }),
    ]);
    expect(h.moved.map((m) => (m.where as { id: string }).id)).toEqual(["d2", "d1"]);
  });

  it("fördelad by triage, goes to attest as the plan says", async () => {
    h.plan.mockResolvedValue({
      ok: true,
      plan: {
        planned: [{ code: "SEX01", data: { costCenterId: "c1" } }],
        signed: [],
        status: "PENDING_APPROVAL",
        attesters: ["sexmastare"],
      },
    });
    const res = await call({
      ...FACTS,
      description: "Affischer",
      rows: [{ costCenterCode: "SEX01" }],
    });
    expect(await res.json()).toEqual({ id: "inv1", status: "PENDING_APPROVAL" });
    expect(h.created[0]).toMatchObject({ status: "PENDING_APPROVAL", resultUnitId: "sex" });
    expect(h.notified).toEqual([{ kind: "SUPPLIER_INVOICE_SUBMITTED", to: ["sexmastare"] }]);
  });

  it("asks what it is for before triage fördelar it", async () => {
    const res = await call({ ...FACTS, rows: [{ costCenterCode: "SEX01" }] });
    expect(res.status).toBe(422);
    expect(h.created).toEqual([]);
  });

  it("wants either a fördelning or a person, not both or neither", async () => {
    expect((await call(FACTS)).status).toBe(422);
    expect(
      (await call({ ...FACTS, assigneeId: "elsa", rows: [{ costCenterCode: "SEX01" }] })).status,
    ).toBe(422);
    expect(h.created).toEqual([]);
  });

  it("refuses somebody nobody may send to", async () => {
    expect((await call({ ...FACTS, assigneeId: "okand" })).status).toBe(422);
  });

  it("refuses a document already on an invoice", async () => {
    h.docs[0].invoiceId = "other";
    expect((await call({ ...FACTS, assigneeId: "elsa" })).status).toBe(409);
  });

  it("refuses somebody who is not triage", async () => {
    h.caps = [];
    expect((await call({ ...FACTS, assigneeId: "elsa" })).status).toBe(403);
  });
});
