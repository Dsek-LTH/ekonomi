import { beforeEach, describe, expect, it, vi } from "vitest";

// Exporting a levfaktura to Fortnox: a supplier invoice must never be made twice.
// The lock is let go only when certain nothing was made, else kept UNCERTAIN.

const h = vi.hoisted(() => ({
  invoice: {} as Record<string, unknown>,
  claimCount: 1,
  capabilities: [] as string[],
  trail: [] as { type: string; actorId: string }[],
  merge: vi.fn(),
  recordFails: false,
  updates: [] as { where: unknown; data: Record<string, unknown> }[],
  events: [] as unknown[],
  create: vi.fn(),
  connect: vi.fn(),
  existing: null as string | null,
  lineWrites: [] as unknown[],
  supplierError: null as Error | null,
  supplier: {
    number: "12",
    name: "Lunds Släp AB",
    orgNo: null,
    bankgiro: "5050-1055",
    plusgiro: null,
    active: true,
  },
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "maja",
  loadUser: async () => ({
    name: "Maja Holm",
    email: "m@dsek.se",
    studentId: "ma1234ho-s",
    roles: ["SKATTMASTARE"],
    capabilities: ["BOOKKEEPING", "INVOICE_TRIAGE", "FORTNOX_LOGIN", ...h.capabilities],
  }),
}));

vi.mock("@/lib/server/db", () => {
  const updateMany = async (args: { where: unknown; data: Record<string, unknown> }) => {
    h.updates.push(args);
    // The first update is the claim; the rest are the lock moving on.
    return { count: h.updates.length === 1 ? h.claimCount : 1 };
  };
  return {
    prisma: {
      supplierInvoice: {
        findFirst: async () => ({
          id: "inv1",
          status: "BOOKED",
          resultUnitId: "unit-sex",
          resultUnit: { name: "Sexmästeriet" },
          supplierName: "Lunds Släp AB",
          fortnoxSupplierNumber: "12",
          invoiceNumber: "20417",
          invoiceDate: new Date("2026-10-20"),
          dueDate: new Date("2026-11-10"),
          amount: 125000,
          ocr: "123456789015",
          bankgiro: "5050-1055",
          plusgiro: null,
          yourReference: "SEX01",
          description: "Släp till nollningen",
          exportClaimState: null,
          exportClaimedAt: null,
          updatedAt: new Date("2026-10-28T10:00:00Z"),
          _count: { documents: 1 },
          allocations: [
            {
              id: "a1",
              approvedById: "klara",
              approvedAt: new Date("2026-10-27T10:00:00Z"),
              amount: null,
              account: "5615",
              project: null,
              comment: null,
              costCenter: { code: "SEX01", name: "Sexmästeriet" },
            },
          ],
          lines: [
            {
              account: "5615",
              costCenterCode: "SEX01",
              project: null,
              description: "Släp",
              debit: 125000,
              credit: 0,
            },
          ],
          rounding: null,
          ...h.invoice,
        }),
        updateMany,
      },
      supplierInvoiceEvent: { findMany: async () => h.trail },
      supplierInvoiceDocument: {
        findMany: async () => [{ objectKey: "k", mimeType: "application/pdf" }],
      },
      user: { findMany: async () => [{ id: "klara", name: "Klara Ström" }] },
      resultUnit: { findMany: async () => [] },
      // The register the export asks what each line's cost centre is (supplierInvoiceRows).
      costCenter: {
        findMany: async () => [
          { code: "SEX01", source: "FORTNOX", active: true },
          { code: "SEX-ALKO", source: "LOCAL", active: true },
        ],
      },
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          supplierInvoice: { updateMany },
          supplierInvoiceLine: {
            deleteMany: async () => h.lineWrites.push("delete"),
            createMany: async (a: unknown) => h.lineWrites.push(a),
          },
          supplierInvoiceEvent: {
            create: async (a: unknown) => {
              if (h.recordFails) throw new Error("database gone");
              h.events.push(a);
            },
          },
        }),
    },
  };
});

vi.mock("@/lib/server/result-units", () => ({
  ownedResultUnits: async () => ({ names: [], prefixes: [] }),
  getPrefixes: async () => [],
  resultUnitNameForCode: () => null,
  costCentreWhereForPrefixes: () => ({}),
}));

vi.mock("@/lib/server/storage", () => ({
  getObjectBuffer: async () => ({
    bytes: Buffer.from("%PDF-1.4"),
    contentType: "application/pdf",
  }),
}));
vi.mock("@/lib/server/pdf-merge", () => ({
  mergeCoverAndReceipts: h.merge,
  PdfMergeError: class extends Error {},
}));
vi.mock("@/lib/server/invoice-cover", () => ({
  invoiceCoverFacts: async () => ({}),
  renderInvoiceCover: async () => new Uint8Array([1]),
}));
vi.mock("@/lib/fortnox/export", () => ({ userToken: async () => ({ ok: true, token: "t" }) }));

vi.mock("@/lib/fortnox", () => {
  class FortnoxError extends Error {
    constructor(
      message: string,
      readonly status?: number,
    ) {
      super(message);
    }
  }
  return {
    FortnoxError,
    refusedByFortnox: (e: unknown) =>
      e instanceof FortnoxError && e.status != null && e.status >= 400 && e.status < 500,
    // The register is read as the organisation; only the writes are Maja's.
    getServiceToken: async () => "service-token",
    getSupplier: async () => {
      if (h.supplierError) throw h.supplierError;
      return h.supplier;
    },
    findSupplierInvoice: async () => h.existing,
    getSupplierInvoice: async (_t: string, n: string) => ({
      givenNumber: n,
      invoiceNumber: "20417",
      invoiceDate: "2026-10-21",
      dueDate: "2026-11-10",
      total: 1250,
      roundOff: 0,
      ocr: "123456789015",
      yourReference: "SEX01",
      ourReference: "Maja",
      rows: [
        { account: "5410", debit: 1250, credit: 0, costCenter: "SEX01", project: null, text: null },
      ],
    }),
    uploadInboxFile: async () => "file-1",
    createSupplierInvoice: h.create,
    connectFileToSupplierInvoice: h.connect,
  };
});

const { POST } = await import("./route");
const { FortnoxError } = (await import("@/lib/fortnox")) as unknown as {
  FortnoxError: new (m: string, s?: number) => Error;
};

const call = (body: object = {}) =>
  POST(
    new Request("http://test/api/supplier-invoices/inv1/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "inv1" }) },
  );

const states = () =>
  h.updates.map((u) => u.data.exportClaimState ?? (u.data.status === "EXPORTED" ? "DONE" : null));

beforeEach(() => {
  h.invoice = {};
  h.claimCount = 1;
  h.capabilities = [];
  h.trail = [{ type: "BOOKED", actorId: "klara" }];
  h.recordFails = false;
  h.merge.mockReset().mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), failed: 0 });
  h.updates = [];
  h.events = [];
  h.existing = null;
  h.lineWrites = [];
  h.create.mockReset();
  h.connect.mockReset();
  h.create.mockResolvedValue("4711");
  h.connect.mockResolvedValue(undefined);
  h.supplier = { ...h.supplier, bankgiro: "5050-1055" };
});

describe("export", () => {
  it("makes the supplier invoice with the attested kontering, and records it", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "EXPORTED",
      givenNumber: "4711",
      attachFailed: null,
    });
    expect(h.create.mock.calls[0][1]).toMatchObject({
      supplierNumber: "12",
      invoiceNumber: "20417",
      invoiceDate: "2026-10-20",
      dueDate: "2026-11-10",
      total: 1250,
      payableAccount: 2440,
      rows: [{ account: 5615, debit: 1250, credit: 0, costCenter: "SEX01", text: "Släp" }],
    });
    expect(states()).toEqual(["CLAIMED", "SENT", "DONE"]);
    expect(h.connect).toHaveBeenCalledWith("t", "file-1", "4711");
  });

  it("puts a local cost centre in the row text, never in Fortnox's cost centre", async () => {
    h.invoice = {
      lines: [
        {
          account: "5615",
          costCenterCode: "SEX-ALKO",
          project: null,
          description: "Öl",
          debit: 125000,
          credit: 0,
        },
      ],
    };
    const res = await call();
    expect(res.status).toBe(200);
    const [row] = (h.create.mock.calls[0][1] as { rows: Record<string, unknown>[] }).rows;
    expect(row.costCenter).toBeUndefined();
    expect(row.text).toBe("Öl (SEX-ALKO)");
  });

  it("refuses a second press while the first holds the lock", async () => {
    h.claimCount = 0;
    const res = await call();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("supplierInvoice.exportInProgress");
    expect(h.create).not.toHaveBeenCalled();
  });

  it("says what Fortnox said when the supplier cannot be read, before taking the lock", async () => {
    h.supplierError = new FortnoxError("Fortnox svarar inte", 503);
    const res = await call();
    h.supplierError = null;
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Fortnox svarar inte");
    expect(h.updates).toEqual([]);
  });

  it("lets the lock go when Fortnox refused outright, so it can be tried again", async () => {
    h.create.mockRejectedValue(new FortnoxError("Kontot finns inte", 400));
    const res = await call();
    expect(res.status).toBe(400);
    expect(h.updates.at(-1)!.data).toEqual({
      exportClaimedAt: null,
      exportClaimedById: null,
      exportClaimState: null,
    });
  });

  it("keeps the lock, uncertain, when Fortnox did not answer", async () => {
    h.create.mockRejectedValue(new Error("The operation was aborted due to timeout"));
    const res = await call();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("supplierInvoice.exportUncertain");
    expect(states().at(-1)).toBe("UNCERTAIN");
  });

  it("keeps the lock, uncertain, on a Fortnox server error too", async () => {
    h.create.mockRejectedValue(new FortnoxError("Internal error", 503));
    await call();
    expect(states().at(-1)).toBe("UNCERTAIN");
  });

  it("ties to the invoice already in Fortnox and takes over its fields and rows", async () => {
    h.existing = "4702";
    h.supplier = { ...h.supplier, bankgiro: "999-9999" };
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "EXPORTED",
      givenNumber: "4702",
      linked: true,
      attachFailed: null,
    });
    expect(h.create).not.toHaveBeenCalled();
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].data).toMatchObject({
      status: "EXPORTED",
      fortnoxGivenNumber: "4702",
      invoiceDate: new Date("2026-10-21"),
      ourReference: "Maja",
    });
    expect(h.lineWrites).toEqual([
      "delete",
      {
        data: [
          {
            invoiceId: "inv1",
            position: 0,
            account: "5410",
            costCenterCode: "SEX01",
            project: null,
            description: null,
            debit: 125000,
            credit: 0,
          },
        ],
      },
    ]);
    expect(h.events[0]).toMatchObject({
      data: {
        type: "EXPORTED",
        comment: "4702",
      },
    });
    expect(h.connect).toHaveBeenCalledWith("t", "file-1", "4702");
  });

  it("stops at a bankgiro the register does not have, before taking the lock", async () => {
    h.supplier = { ...h.supplier, bankgiro: "999-9999" };
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "supplierInvoice.giroMismatch",
      giroMismatch: true,
    });
    expect(h.updates).toHaveLength(0);
    expect((await call({ confirmGiro: true })).status).toBe(200);
  });

  it.each([
    ["made", null],
    ["found there", "4702"],
  ])("is still exported when only attaching the PDF to one %s failed", async (_, existing) => {
    h.existing = existing;
    h.connect.mockRejectedValue(new Error("connect failed"));
    const res = await call();
    expect(await res.json()).toMatchObject({
      status: "EXPORTED",
      attachFailed: "connect failed",
    });
  });

  it("refuses an invoice that is not complete", async () => {
    h.invoice = { invoiceNumber: null };
    const res = await call();
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("supplierInvoice.noInvoiceNumber");
  });

  it("refuses whoever konterade it, unless exempt", async () => {
    h.trail = [
      { type: "BOOKED", actorId: "klara" },
      { type: "EDITED", actorId: "maja" },
    ];
    const res = await call();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("supplierInvoice.ownBooking");
    expect(h.updates).toEqual([]);
    h.capabilities = ["REVIEW_OWN_BOOKING"];
    expect((await call()).status).toBe(200);
  });

  it("takes over an export that died before asking Fortnox, only as it was read", async () => {
    const claimedAt = new Date(Date.now() - 6 * 60_000);
    h.invoice = { exportClaimState: "CLAIMED", exportClaimedAt: claimedAt };
    expect((await call()).status).toBe(200);
    expect(h.updates[0].where).toEqual({
      id: "inv1",
      status: "BOOKED",
      exportClaimState: "CLAIMED",
      exportClaimedAt: claimedAt,
      updatedAt: new Date("2026-10-28T10:00:00Z"),
    });
  });

  it("calls one sent long ago without an answer uncertain", async () => {
    h.invoice = { exportClaimState: "SENT", exportClaimedAt: new Date(Date.now() - 11 * 60_000) };
    const res = await call();
    expect((await res.json()).error).toBe("supplierInvoice.exportUncertain");
    expect(h.create).not.toHaveBeenCalled();
  });

  it("keeps the lock, uncertain, when the invoice was made and could not be recorded", async () => {
    h.recordFails = true;
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      error: "supplierInvoice.exportUnrecorded",
      errorValues: { number: "4711" },
    });
    expect(states().at(-1)).toBe("UNCERTAIN");
  });

  it("says when a document could not be put in the PDF", async () => {
    h.merge.mockResolvedValue({ bytes: new Uint8Array([1]), failed: 1 });
    expect(await (await call()).json()).toMatchObject({ status: "EXPORTED", documentsMissing: 1 });
  });
});
