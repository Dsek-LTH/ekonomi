import { beforeEach, describe, expect, it, vi } from "vitest";

// A levfaktura's way through the inkorg and the attest.

type Alloc = {
  id: string;
  approvedById: string | null;
  amount: number | null;
  account: string | null;
  costCenter: { code: string; name: string };
};

const h = vi.hoisted(() => ({
  capabilities: [] as string[],
  roles: ["ORDINARIE"] as string[],
  ownedUnits: [] as string[],
  invoice: {} as Record<string, unknown>,
  allocations: [] as Alloc[],
  lines: [] as { account: string; debit: number; credit: number }[],
  lineDelete: vi.fn(),
  remaining: 0,
  invoiceUpdate: vi.fn(),
  allocationUpdate: vi.fn(),
  allocationDelete: vi.fn(),
  allocationCreate: vi.fn(),
  event: vi.fn(),
  notify: vi.fn(),
  attesters: [] as string[],
  reading: { fields: {}, supplier: null } as { fields: Record<string, unknown>; supplier: null },
  duplicates: { local: null, fortnox: null, fortnoxChecked: true } as {
    local: { id: string; reference: string | null; status: string } | null;
    fortnox: string | null;
    fortnoxChecked: boolean;
  },
}));

vi.mock("@/lib/server/supplier-invoice-duplicates", async (actual) => ({
  ...(await actual<typeof import("@/lib/server/supplier-invoice-duplicates")>()),
  findInvoiceDuplicates: async () => h.duplicates,
}));

vi.mock("@/lib/server/invoice-documents", () => ({ readInvoiceScan: async () => h.reading }));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "actor",
  loadUser: async () => ({
    name: "Klara",
    email: "k@dsek.se",
    studentId: "kl1234ss-s",
    roles: h.roles,
    capabilities: h.capabilities,
  }),
}));

vi.mock("@/lib/server/db", () => ({
  prisma: {
    supplierInvoice: {
      findFirst: async () => ({
        id: "inv1",
        status: "ASSIGNED",
        resultUnitId: "unit-cafe",
        resultUnit: { name: "Caféutskottet" },
        supplierName: null,
        invoiceNumber: null,
        description: "Släp",
        amount: null,
        dueDate: null,
        prefilled: [],
        rounding: null,
        exportClaimState: null,
        exportClaimedAt: null,
        lines: h.lines,
        _count: { documents: 1 },
        ...h.invoice,
        allocations: h.allocations,
      }),
    },
    resultUnit: {
      findUnique: async () => ({ id: "unit-sex", name: "Sexmästeriet" }),
      findMany: async () => [],
    },
    costCenter: {
      findMany: async ({ where }: { where: { code: { in: string[] } } }) =>
        where.code.in.map((code, i) => ({ id: `cc-${i}-${code}`, code, active: true })),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        supplierInvoice: { updateMany: h.invoiceUpdate },
        supplierInvoiceAllocation: {
          updateMany: h.allocationUpdate,
          deleteMany: h.allocationDelete,
          createMany: h.allocationCreate,
          count: async () => h.remaining,
        },
        supplierInvoiceLine: { deleteMany: h.lineDelete },
        supplierInvoiceEvent: { create: h.event },
      }),
  },
}));

vi.mock("@/lib/server/result-units", () => ({
  getResultUnitOwners: async () => [
    { id: "chief", resultUnits: ["Sexmästeriet", "Caféutskottet"] },
  ],
  ownedResultUnits: async () => ({
    names: h.ownedUnits,
    prefixes: h.ownedUnits.length ? ["SEX"] : [],
  }),
  getPrefixes: async () => [
    { value: "SEX", resultUnitId: "unit-sex", resultUnitName: "Sexmästeriet" },
    { value: "CAFE", resultUnitId: "unit-cafe", resultUnitName: "Caféutskottet" },
  ],
  resultUnitNameForCode: (code: string) =>
    code.startsWith("SEX") ? "Sexmästeriet" : code.startsWith("CAFE") ? "Caféutskottet" : null,
  costCentreWhereForPrefixes: (prefixes: string[]) => ({
    OR: prefixes.map((p) => ({ code: { startsWith: p } })),
  }),
}));

vi.mock("@/lib/data/supplier-invoices", async (actual) => ({
  ...(await actual<typeof import("@/lib/data/supplier-invoices")>()),
  getInvoiceAssignees: async () => [{ id: "elsa", name: "Elsa", units: [] }],
}));

vi.mock("@/lib/server/notify", () => ({
  notify: h.notify,
  attestersOf: async () => h.attesters,
  deliverSoon: () => {},
}));

const { POST } = await import("./route");

// Every move restates the export lock it was read with, and leaves none behind.
const FREE = { exportClaimState: null, exportClaimedAt: null };
const CLEARED = { ...FREE, exportClaimedById: null };

const call = (body: object) =>
  POST(
    new Request("http://test/api/supplier-invoices/inv1/transition", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "inv1" }) },
  );

const row = (over: Partial<Alloc> = {}): Alloc => ({
  id: "a1",
  approvedById: null,
  amount: null,
  account: null,
  costCenter: { code: "SEX01", name: "Sexmästeriet" },
  ...over,
});

const asSexmastare = () => {
  h.roles = ["RESULTATANSVARIG"];
  h.capabilities = ["ATTEST_VIEW"];
  h.ownedUnits = ["Sexmästeriet"];
};

beforeEach(() => {
  h.duplicates = { local: null, fortnox: null, fortnoxChecked: true };
  h.capabilities = [];
  h.roles = ["ORDINARIE"];
  h.ownedUnits = [];
  h.invoice = {};
  h.allocations = [];
  h.lines = [];
  h.remaining = 0;
  h.attesters = [];
  h.reading = { fields: {}, supplier: null };
  for (const fn of [
    h.invoiceUpdate,
    h.allocationUpdate,
    h.allocationDelete,
    h.allocationCreate,
    h.lineDelete,
    h.event,
    h.notify,
  ]) {
    fn.mockReset();
    fn.mockResolvedValue({ count: 1 });
  }
});

const assigned = {
  status: "ASSIGNED",
  resultUnitId: "unit-sex",
  resultUnit: { name: "Sexmästeriet" },
};

describe("assign, to another person", () => {
  it("gives it to them and mails them, keeping where it was", async () => {
    h.capabilities = ["INVOICE_TRIAGE"];
    const res = await call({ action: "assign", assigneeId: "elsa" });
    expect(res.status).toBe(200);
    expect(h.invoiceUpdate).toHaveBeenCalledWith({
      where: { id: "inv1", status: "ASSIGNED", ...FREE },
      data: expect.objectContaining({
        status: "ASSIGNED",
        assigneeId: "elsa",
        resultUnitId: null,
        assignedById: "actor",
      }),
    });
    expect(h.event.mock.calls[0][0].data.diff).toEqual({ from: "Caféutskottet", to: "Elsa" });
    expect(h.notify.mock.calls[0][1]).toBe("SUPPLIER_INVOICE_ASSIGNED");
    expect(h.notify.mock.calls[0][2]).toEqual(["elsa"]);
  });

  it("is open to the person it was sent to", async () => {
    h.invoice = { resultUnitId: null, resultUnit: null, assigneeId: "actor" };
    expect((await call({ action: "assign", assigneeId: "elsa" })).status).toBe(200);
    expect(h.invoiceUpdate.mock.calls[0][0].data.assigneeId).toBe("elsa");
  });

  it("needs a person, and one who can open it", async () => {
    h.capabilities = ["INVOICE_TRIAGE"];
    expect((await call({ action: "assign" })).status).toBe(422);
    expect((await call({ action: "assign", assigneeId: "okand" })).status).toBe(422);
    expect(h.invoiceUpdate).not.toHaveBeenCalled();
  });

  it("is not for somebody it is not with", async () => {
    h.capabilities = ["BOOKKEEPING"];
    expect((await call({ action: "assign", assigneeId: "elsa" })).status).toBe(403);
  });

  it("answers 409 when somebody moved it first", async () => {
    h.capabilities = ["INVOICE_TRIAGE"];
    h.invoiceUpdate.mockResolvedValue({ count: 0 });
    expect((await call({ action: "assign", assigneeId: "elsa" })).status).toBe(409);
    expect(h.notify).not.toHaveBeenCalled();
  });
});

describe("attest, as the fördelning", () => {
  beforeEach(() => {
    asSexmastare();
    h.invoice = assigned;
  });

  const read = { amount: 125000, dueDate: "2026-11-30" };

  it("fördelar and attests in one step, the whole invoice on one cost centre", async () => {
    const res = await call({
      action: "attest",
      rows: [{ costCenterCode: "sex01" }],
      ...read,
      description: "Släp",
    });
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("APPROVED");
    const created = h.allocationCreate.mock.calls[0][0].data;
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      costCenterId: "cc-0-SEX01",
      amount: null,
      approvedById: "actor",
    });
    expect(h.invoiceUpdate).toHaveBeenCalledWith({
      where: { id: "inv1", status: "ASSIGNED", ...FREE },
      data: {
        ...CLEARED,
        status: "APPROVED",
        amount: 125000,
        rounding: null,
        dueDate: new Date("2026-11-30T00:00:00.000Z"),
        description: "Släp",
        prefilled: [],
      },
    });
    expect(h.event.mock.calls.map((c) => c[0].data.type)).toEqual([
      "COST_CENTER_APPROVED",
      "APPROVED",
    ]);
    // A kontering made from an earlier split goes with it.
    expect(h.lineDelete).toHaveBeenCalledWith({ where: { invoiceId: "inv1" } });
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("needs the amount and the due date", async () => {
    const rows = [{ costCenterCode: "SEX01" }];
    expect(
      (await (await call({ action: "attest", rows, dueDate: read.dueDate })).json()).error,
    ).toBe("supplierInvoice.noAmount");
    expect((await (await call({ action: "attest", rows, amount: read.amount })).json()).error).toBe(
      "supplierInvoice.noDueDate",
    );
    expect(h.invoiceUpdate).not.toHaveBeenCalled();
  });

  it("needs to say what the invoice is for", async () => {
    const rows = [{ costCenterCode: "SEX01" }];
    expect(
      (await (await call({ action: "attest", rows, ...read, description: null })).json()).error,
    ).toBe("supplierInvoice.noDescription");
    expect(h.invoiceUpdate).not.toHaveBeenCalled();
  });

  it("signs its own share of a split and asks the other unit for the rest", async () => {
    h.attesters = ["cafe-chief"];
    const res = await call({
      ...read,
      action: "attest",
      rows: [
        { costCenterCode: "SEX01", amount: 80000 },
        { costCenterCode: "CAFE01", amount: 45000 },
      ],
    });
    expect((await res.json()).status).toBe("PENDING_APPROVAL");
    const created = h.allocationCreate.mock.calls[0][0].data;
    expect(created.map((r: { approvedById: string | null }) => r.approvedById)).toEqual([
      "actor",
      null,
    ]);
    expect(h.notify).toHaveBeenCalledWith(
      expect.anything(),
      "SUPPLIER_INVOICE_SUBMITTED",
      ["cafe-chief"],
      expect.anything(),
      { exclude: ["actor"] },
    );
  });

  it("splits against the amount the unit read, and fills the rest from the PDF", async () => {
    h.invoice = { ...h.invoice, amount: 100000, prefilled: ["amount", "dueDate"] };
    h.reading = { fields: { amount: 99900, invoiceNumber: "20417" }, supplier: null };
    const rows = [
      { costCenterCode: "SEX01", amount: 80000 },
      { costCenterCode: "SEX02", amount: 45000 },
    ];
    // Against the 1 000 kr already on it the rows are too much; against 1 250 they meet.
    expect((await call({ action: "attest", rows, dueDate: read.dueDate })).status).toBe(422);
    const res = await call({ action: "attest", rows, ...read });
    expect(res.status).toBe(200);
    expect(h.invoiceUpdate).toHaveBeenCalledWith({
      where: { id: "inv1", status: "ASSIGNED", ...FREE },
      data: {
        ...CLEARED,
        status: "APPROVED",
        amount: 125000,
        rounding: null,
        dueDate: new Date("2026-11-30T00:00:00.000Z"),
        invoiceNumber: "20417",
        // What the unit typed is theirs; what was only read stays marked.
        prefilled: ["invoiceNumber"],
      },
    });
  });

  it("keeps the facts the unit vouches for as its own, and what it left empty empty", async () => {
    h.reading = {
      fields: {
        invoiceNumber: "20417",
        invoiceDate: "2026-11-01",
        ourReference: "SEX01",
        rounding: 25,
        ocr: "123456789015",
      },
      supplier: null,
    };
    const res = await call({
      action: "attest",
      rows: [{ costCenterCode: "SEX01" }],
      ...read,
      description: "Släp",
      rounding: null,
      invoiceNumber: "20417",
      invoiceDate: "2026-11-02",
      ourReference: null,
    });
    expect(res.status).toBe(200);
    expect(h.invoiceUpdate).toHaveBeenCalledWith({
      where: { id: "inv1", status: "ASSIGNED", ...FREE },
      data: {
        ...CLEARED,
        status: "APPROVED",
        amount: 125000,
        rounding: null,
        dueDate: new Date("2026-11-30T00:00:00.000Z"),
        description: "Släp",
        invoiceNumber: "20417",
        invoiceDate: new Date("2026-11-02T00:00:00.000Z"),
        ourReference: null,
        // Who is paid is the treasury's: read, and marked for it to check.
        ocr: "123456789015",
        prefilled: ["ocr"],
      },
    });
  });

  it("refuses a split without every share", async () => {
    const res = await call({
      ...read,
      action: "attest",
      rows: [{ costCenterCode: "SEX01", amount: 80000 }, { costCenterCode: "SEX02" }],
    });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("supplierInvoice.splitNeedsAmounts");
    expect(h.invoiceUpdate).not.toHaveBeenCalled();
  });

  it("refuses an invoice without its PDF", async () => {
    h.invoice = { ...assigned, _count: { documents: 0 } };
    const res = await call({ action: "attest", rows: [{ costCenterCode: "SEX01" }], ...read });
    expect((await res.json()).error).toBe("supplierInvoice.noDocument");
  });

  it("is not another unit's to attest", async () => {
    h.ownedUnits = [];
    expect((await call({ action: "attest", rows: [{ costCenterCode: "SEX01" }] })).status).toBe(
      403,
    );
  });
});

describe("attest, another unit's share", () => {
  it("signs only the viewer's unsigned rows, and finishes on the last", async () => {
    h.roles = ["RESULTATANSVARIG"];
    h.capabilities = ["ATTEST_VIEW"];
    h.ownedUnits = ["Caféutskottet"];
    h.invoice = { ...assigned, status: "PENDING_APPROVAL" };
    h.allocations = [
      row({ id: "a1", approvedById: "klara", amount: 80000 }),
      row({ id: "a2", amount: 45000, costCenter: { code: "CAFE01", name: "Caféet" } }),
    ];
    const res = await call({ action: "attest" });
    expect((await res.json()).status).toBe("APPROVED");
    expect(h.allocationUpdate).toHaveBeenCalledWith({
      where: { id: { in: ["a2"] }, approvedById: null },
      data: expect.objectContaining({ approvedById: "actor" }),
    });
    expect(h.allocationCreate).not.toHaveBeenCalled();
  });
});

describe("attest, while somebody else acts", () => {
  beforeEach(() => {
    h.roles = ["RESULTATANSVARIG"];
    h.capabilities = ["ATTEST_VIEW"];
    h.ownedUnits = ["Caféutskottet"];
    h.invoice = { ...assigned, status: "PENDING_APPROVAL" };
    h.allocations = [
      row({ id: "a1", amount: 80000 }),
      row({ id: "a2", amount: 45000, costCenter: { code: "CAFE01", name: "Caféet" } }),
    ];
  });

  it("holds the invoice's row before signing, and leaves it waiting for the rest", async () => {
    h.remaining = 1;
    expect((await (await call({ action: "attest" })).json()).status).toBe("PENDING_APPROVAL");
    expect(h.invoiceUpdate).toHaveBeenCalledTimes(1);
    expect(h.invoiceUpdate.mock.calls[0][0].data.status).toBe("PENDING_APPROVAL");
    expect(h.invoiceUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      h.allocationUpdate.mock.invocationCallOrder[0],
    );
  });

  it("signs nothing on an invoice sent back in the meantime", async () => {
    h.remaining = 1;
    h.invoiceUpdate.mockResolvedValue({ count: 0 });
    expect((await call({ action: "attest" })).status).toBe(409);
    expect(h.allocationUpdate).not.toHaveBeenCalled();
    expect(h.event).not.toHaveBeenCalled();
  });
});

describe("withdraw_attest", () => {
  it("takes the signer's own signature off and puts it back to waiting", async () => {
    asSexmastare();
    h.invoice = { ...assigned, status: "APPROVED" };
    h.allocations = [row({ approvedById: "actor" })];
    const res = await call({ action: "withdraw_attest" });
    expect((await res.json()).status).toBe("ASSIGNED");
    expect(h.allocationUpdate).toHaveBeenCalledWith({
      where: { id: { in: ["a1"] }, approvedById: "actor" },
      data: { approvedById: null, approvedAt: null },
    });
  });
});

describe("book, the treasury's kontering", () => {
  const complete = {
    ...assigned,
    status: "APPROVED",
    fortnoxSupplierNumber: "12",
    invoiceNumber: "20417",
    invoiceDate: new Date("2026-10-20"),
    dueDate: new Date("2026-11-30"),
    amount: 125000,
  };

  it("marks a complete kontering konterad, and nothing goes to Fortnox", async () => {
    h.capabilities = ["BOOKKEEPING"];
    h.invoice = complete;
    h.allocations = [row({ approvedById: "klara" })];
    h.lines = [{ account: "5615", debit: 125000, credit: 0 }];
    const res = await call({ action: "book" });
    expect((await res.json()).status).toBe("BOOKED");
    expect(h.invoiceUpdate).toHaveBeenCalledWith({
      where: { id: "inv1", status: "APPROVED", ...FREE },
      data: { ...CLEARED, status: "BOOKED" },
    });
    expect(h.event.mock.calls.map((c) => c[0].data.type)).toEqual(["BOOKED"]);
  });

  it("refuses one that is not enough to send yet", async () => {
    h.capabilities = ["BOOKKEEPING"];
    h.invoice = complete;
    h.allocations = [row({ approvedById: "klara" })];
    h.lines = [{ account: "5615", debit: 120000, credit: 0 }];
    expect((await (await call({ action: "book" })).json()).error).toBe(
      "supplierInvoice.unbalanced",
    );
    expect(h.invoiceUpdate).not.toHaveBeenCalled();
  });

  it("refuses a copy of one already here or in Fortnox", async () => {
    h.capabilities = ["BOOKKEEPING"];
    h.invoice = complete;
    h.allocations = [row({ approvedById: "klara" })];
    h.lines = [{ account: "5615", debit: 125000, credit: 0 }];
    h.duplicates = {
      local: { id: "inv0", reference: "LEV-1", status: "BOOKED" },
      fortnox: null,
      fortnoxChecked: true,
    };
    let res = await call({ action: "book" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("supplierInvoice.duplicateLocal");
    h.duplicates = { local: null, fortnox: "88", fortnoxChecked: true };
    res = await call({ action: "book" });
    expect((await res.json()).error).toBe("supplierInvoice.duplicateFortnox");
    expect(h.invoiceUpdate).not.toHaveBeenCalled();
  });

  it("is the bookkeepers', and only once it is attested", async () => {
    h.capabilities = ["INVOICE_TRIAGE"];
    h.invoice = complete;
    expect((await call({ action: "book" })).status).toBe(403);
    h.capabilities = ["BOOKKEEPING"];
    h.invoice = { ...complete, status: "PENDING_APPROVAL" };
    expect((await call({ action: "book" })).status).toBe(409);
  });
});

describe("request_changes", () => {
  it("needs a comment, and is the treasury's once attested", async () => {
    h.capabilities = ["BOOKKEEPING"];
    h.invoice = { ...assigned, status: "APPROVED" };
    h.allocations = [row({ approvedById: "klara" })];
    expect((await call({ action: "request_changes" })).status).toBe(422);
    const res = await call({ action: "request_changes", comment: "Fel kostnadsställe" });
    expect((await res.json()).status).toBe("CHANGES_REQUESTED");

    h.capabilities = ["BOOKKEEPING_VIEW"];
    expect((await call({ action: "request_changes", comment: "x" })).status).toBe(403);
  });
});

describe("redistribute", () => {
  const split = () => [
    row({ id: "a1", approvedById: "actor", amount: 80000 }),
    row({ id: "a2", amount: 45000, costCenter: { code: "CAFE01", name: "Caféet" } }),
  ];

  it("takes every signature off and gives the split back to the unit", async () => {
    asSexmastare();
    h.invoice = { ...assigned, status: "PENDING_APPROVAL" };
    h.allocations = split();
    const res = await call({ action: "redistribute" });
    expect((await res.json()).status).toBe("ASSIGNED");
    expect(h.allocationUpdate).toHaveBeenCalledWith({
      where: { invoiceId: "inv1" },
      data: { approvedById: null, approvedAt: null },
    });
  });

  it("is the proposing unit's, not the unit asked to sign", async () => {
    h.roles = ["RESULTATANSVARIG"];
    h.capabilities = ["ATTEST_VIEW"];
    h.ownedUnits = ["Caféutskottet"];
    h.invoice = { ...assigned, status: "PENDING_APPROVAL" };
    h.allocations = split();
    expect((await call({ action: "redistribute" })).status).toBe(403);
    expect(h.allocationUpdate).not.toHaveBeenCalled();
  });
});

describe("while an export holds the invoice", () => {
  const book = () => call({ action: "request_changes", comment: "Fel konto" });

  beforeEach(() => {
    h.capabilities = ["BOOKKEEPING"];
  });

  it("refuses every move while it runs or its outcome is unknown", async () => {
    h.invoice = { status: "BOOKED", exportClaimState: "SENT", exportClaimedAt: new Date() };
    expect((await (await book()).json()).error).toBe("supplierInvoice.exportInProgress");
    h.invoice = { status: "BOOKED", exportClaimState: "UNCERTAIN", exportClaimedAt: new Date() };
    expect((await (await book()).json()).error).toBe("supplierInvoice.exportUncertain");
    expect(h.invoiceUpdate).not.toHaveBeenCalled();
  });

  it("takes the lock off when it was abandoned before anything was sent", async () => {
    const exportClaimedAt = new Date(Date.now() - 6 * 60_000);
    h.invoice = { status: "BOOKED", exportClaimState: "CLAIMED", exportClaimedAt };
    expect((await book()).status).toBe(200);
    expect(h.invoiceUpdate).toHaveBeenCalledWith({
      where: { id: "inv1", status: "BOOKED", exportClaimState: "CLAIMED", exportClaimedAt },
      data: { ...CLEARED, status: "CHANGES_REQUESTED" },
    });
  });
});
