import { beforeEach, describe, expect, it, vi } from "vitest";

const row = { text: "GAFFEL", amount: 2488, net: 1990, rate: 25, mark: null };
const h = vi.hoisted(() => ({
  doc: null as { invoiceId: string | null; scan: unknown } | null,
  may: true,
}));

vi.mock("@/lib/api/guard", async () => ({
  gate: async () => ({ ok: true, actor: { id: "maja" } }),
  fail: (status: number, error: string) => new Response(JSON.stringify({ error }), { status }),
}));
vi.mock("@/lib/server/db", () => ({
  prisma: { supplierInvoiceDocument: { findUnique: async () => h.doc } },
}));
vi.mock("@/lib/api/supplier-invoice-access", () => ({
  loadInboxDocumentFor: async () => ({ ok: h.may }),
  loadInvoiceFor: async () => ({ ok: h.may }),
}));
vi.mock("@/lib/server/storage", () => ({ getObjectBuffer: vi.fn() }));
vi.mock("@/lib/server/supplier-register", () => ({ supplierMatcher: vi.fn() }));

const { ROWS_VERSION } = await import("@/lib/server/document-rows");
const { GET } = await import("./route");
const get = () => GET(new Request("http://test/x"), { params: Promise.resolve({ id: "d1" }) });
const scan = (rows?: unknown) => ({ v: 5, fields: {}, where: {}, rows });

beforeEach(() => {
  h.may = true;
  h.doc = { invoiceId: "inv1", scan: scan({ v: ROWS_VERSION, list: [row] }) };
});

describe("GET rows", () => {
  it("gives the rows kept with the scan", async () => {
    expect(await (await get()).json()).toEqual({ rows: [row] });
  });

  it("says none are kept for a scan without rows, with rows of another version, or no scan", async () => {
    for (const s of [scan(), scan({ v: 0, list: [row] }), null]) {
      h.doc = { invoiceId: null, scan: s };
      expect(await (await get()).json()).toEqual({ rows: null });
    }
  });

  it("is a 404 to one who may not see the document", async () => {
    h.may = false;
    for (const invoiceId of ["inv1", null]) {
      h.doc = { invoiceId, scan: scan({ v: ROWS_VERSION, list: [row] }) };
      expect((await get()).status).toBe(404);
    }
  });
});
