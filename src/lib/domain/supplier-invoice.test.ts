import { describe, expect, it } from "vitest";
import {
  attestBlocker,
  costTotal,
  daysUntilDue,
  documentCapabilities,
  exportBlocker,
  parseRounding,
  invoiceCapabilities,
  invoiceQueue,
  type InvoiceFacts,
  type InvoiceViewer,
} from "./supplier-invoice";
import type { Capability, Role } from "./types";

const viewer = (
  capabilities: Capability[] = [],
  ownedResultUnitIds: string[] = [],
  roles: Role[] = ownedResultUnitIds.length ? ["RESULTATANSVARIG"] : ["ORDINARIE"],
  id = "v",
): InvoiceViewer => ({ id, roles, capabilities, ownedResultUnitIds });

const triage = viewer(["INVOICE_TRIAGE"]);
const treasurer = viewer(["INVOICE_TRIAGE", "BOOKKEEPING"]);
const sexm = viewer(["ATTEST_VIEW"], ["unit-sex"]);
const cafe = viewer(["ATTEST_VIEW"], ["unit-cafe"]);
const revisor = viewer(["BOOKKEEPING_VIEW"]);

const invoice = (over: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  status: "ASSIGNED",
  resultUnitId: "unit-sex",
  allocations: [],
  ...over,
});

describe("attestBlocker", () => {
  it("lets one row through without an amount: it is the whole invoice", () => {
    expect(
      attestBlocker({ documentCount: 1, rows: [{ amount: null }], invoiceAmount: null }),
    ).toBeNull();
  });

  it("wants the PDF first", () => {
    expect(attestBlocker({ documentCount: 0, rows: [{ amount: null }], invoiceAmount: null })).toBe(
      "supplierInvoice.noDocument",
    );
  });

  it("wants a share on every row of a split", () => {
    expect(
      attestBlocker({
        documentCount: 1,
        rows: [{ amount: 50000 }, { amount: null }],
        invoiceAmount: null,
      }),
    ).toBe("supplierInvoice.splitNeedsAmounts");
  });

  it("holds a split to the total when the total is known", () => {
    const rows = [{ amount: 50000 }, { amount: 40000 }];
    expect(attestBlocker({ documentCount: 1, rows, invoiceAmount: 100000 })).toBe(
      "supplierInvoice.allocationSumMismatch",
    );
    expect(attestBlocker({ documentCount: 1, rows, invoiceAmount: 90000 })).toBeNull();
  });

  it("takes the öresutjämning off what a split must add up to", () => {
    // Lines of 899,56 to pay as 900,00.
    const rows = [{ amount: 50000 }, { amount: 39956 }];
    expect(attestBlocker({ documentCount: 1, rows, invoiceAmount: 90000 })).toBe(
      "supplierInvoice.allocationSumMismatch",
    );
    expect(
      attestBlocker({ documentCount: 1, rows, invoiceAmount: 90000, rounding: 44 }),
    ).toBeNull();
  });

  it("lets a split through while the total is unknown, for the export to check", () => {
    expect(
      attestBlocker({
        documentCount: 1,
        rows: [{ amount: 50000 }, { amount: 40000 }],
        invoiceAmount: null,
      }),
    ).toBeNull();
  });
});

describe("exportBlocker", () => {
  const ready = {
    fortnoxSupplierNumber: "12",
    invoiceNumber: "20417",
    invoiceDate: "2026-10-20",
    dueDate: "2026-11-10",
    amount: 125000,
    ocr: null,
    rounding: null,
    shares: [null],
    lines: [{ account: "5615", debit: 125000, credit: 0 }],
  };

  it("lets a complete invoice through", () => {
    expect(exportBlocker(ready)).toBeNull();
  });

  it("takes an OCR grouped the way it is printed", () => {
    expect(exportBlocker({ ...ready, ocr: "1234 5678-97" })).toBeNull();
  });

  it("checks a split against the amount less the rounding", () => {
    const split = {
      ...ready,
      rounding: 44,
      shares: [100000, 24956],
      lines: [
        { account: "5615", debit: 100000, credit: 0 },
        { account: "5615", debit: 24956, credit: 0 },
      ],
    };
    expect(exportBlocker(split)).toBeNull();
    expect(exportBlocker({ ...split, shares: [100000, 25000] })).toBe(
      "supplierInvoice.allocationSumMismatch",
    );
  });

  it("counts the rounding and any credit line into what is booked", () => {
    expect(
      exportBlocker({
        ...ready,
        rounding: 44,
        lines: [
          { account: "5615", debit: 130000, credit: 0 },
          { account: "5615", debit: 0, credit: 5044 },
        ],
      }),
    ).toBeNull();
  });

  it.each([
    [{ fortnoxSupplierNumber: null }, "supplierInvoice.noSupplier"],
    [{ invoiceNumber: " " }, "supplierInvoice.noInvoiceNumber"],
    [{ invoiceDate: null }, "supplierInvoice.noInvoiceDate"],
    [{ dueDate: null }, "supplierInvoice.noDueDate"],
    [{ amount: null }, "supplierInvoice.noAmount"],
    [{ ocr: "1" }, "supplierInvoice.badOcr"],
    [{ ocr: "1234567890" }, "supplierInvoice.badOcr"],
    [{ ocr: "12345 abc" }, "supplierInvoice.badOcr"],
    [{ ocr: "1".repeat(26) }, "supplierInvoice.badOcr"],
    [{ shares: [100000, 20000] }, "supplierInvoice.allocationSumMismatch"],
    [{ lines: [] }, "supplierInvoice.noLines"],
    [{ lines: [{ account: "", debit: 125000, credit: 0 }] }, "supplierInvoice.lineNoAccount"],
    [{ lines: [{ account: "5615", debit: 0, credit: 0 }] }, "supplierInvoice.lineNoAmount"],
    [{ lines: [{ account: "5615", debit: 120000, credit: 0 }] }, "supplierInvoice.unbalanced"],
  ])("refuses %o", (change, code) => {
    expect(exportBlocker({ ...ready, ...change })).toBe(code);
  });
});

describe("invoiceCapabilities", () => {
  it("lets the unit fördela it and send it back, and nothing of the treasury's", () => {
    expect(invoiceCapabilities(sexm, invoice())).toMatchObject({
      canAllocate: true,
      canReturnToInbox: true,
      canMove: false,
      canBook: false,
    });
    expect(invoiceCapabilities(cafe, invoice())).toMatchObject({
      canAllocate: false,
      canReturnToInbox: false,
    });
  });

  it("lets triage fördela on a unit's behalf, move it, or take it back", () => {
    expect(invoiceCapabilities(triage, invoice())).toMatchObject({
      canAllocate: true,
      canMove: true,
      canReturnToInbox: true,
    });
  });

  it("never moves or returns an invoice anybody has signed", () => {
    for (const status of ["PENDING_APPROVAL", "APPROVED", "BOOKED", "EXPORTED"] as const) {
      expect(invoiceCapabilities(triage, invoice({ status }))).toMatchObject({
        canMove: false,
        canReturnToInbox: false,
      });
    }
  });

  it("asks another unit only for its unsigned share", () => {
    const split = invoice({
      status: "PENDING_APPROVAL",
      allocations: [
        { approved: true, approvedById: "klara", viewerMayAttest: false },
        { approved: false, viewerMayAttest: true },
      ],
    });
    expect(invoiceCapabilities(cafe, split)).toMatchObject({
      canAttest: true,
      canRequestChanges: true,
      canAllocate: false,
    });
    // From Sexmästeriet's side the unsigned row is not theirs to sign.
    const fromSex = invoice({
      status: "PENDING_APPROVAL",
      allocations: [
        { approved: true, approvedById: "klara", viewerMayAttest: true },
        { approved: false, viewerMayAttest: false },
      ],
    });
    expect(invoiceCapabilities(sexm, fromSex).canAttest).toBe(false);
  });

  it("lets a signer take their own signature back until it is in Fortnox", () => {
    const signed = { approved: true, approvedById: "klara", viewerMayAttest: true };
    const klara = viewer(["ATTEST_VIEW"], ["unit-sex"], ["RESULTATANSVARIG"], "klara");
    expect(
      invoiceCapabilities(klara, invoice({ status: "APPROVED", allocations: [signed] }))
        .canWithdrawAttest,
    ).toBe(true);
    expect(
      invoiceCapabilities(klara, invoice({ status: "BOOKED", allocations: [signed] }))
        .canWithdrawAttest,
    ).toBe(true);
    expect(
      invoiceCapabilities(klara, invoice({ status: "EXPORTED", allocations: [signed] }))
        .canWithdrawAttest,
    ).toBe(false);
    expect(
      invoiceCapabilities(sexm, invoice({ status: "APPROVED", allocations: [signed] }))
        .canWithdrawAttest,
    ).toBe(false);
  });

  it("lets the unit that proposed a split reopen it while others sign, and nobody else", () => {
    const waiting = invoice({
      status: "PENDING_APPROVAL",
      allocations: [
        { approved: true, approvedById: "klara", viewerMayAttest: false },
        { approved: false, viewerMayAttest: false },
      ],
    });
    expect(invoiceCapabilities(sexm, waiting).canRedistribute).toBe(true);
    expect(invoiceCapabilities(triage, waiting).canRedistribute).toBe(true);
    expect(invoiceCapabilities(cafe, waiting).canRedistribute).toBe(false);
    // Fully attested, the way back is the treasury's request for changes.
    expect(invoiceCapabilities(sexm, invoice({ status: "APPROVED" })).canRedistribute).toBe(false);
  });

  it("gives the kontering to the treasury until it is sent, and never to a revisor", () => {
    expect(invoiceCapabilities(treasurer, invoice({ status: "APPROVED" }))).toMatchObject({
      canBook: true,
      canSend: false,
      canRequestChanges: true,
    });
    expect(invoiceCapabilities(treasurer, invoice({ status: "BOOKED" }))).toMatchObject({
      canBook: true,
      canSend: true,
      canRequestChanges: true,
    });
    expect(invoiceCapabilities(treasurer, invoice({ status: "EXPORTED" }))).toMatchObject({
      canBook: false,
      canSend: false,
    });
    expect(invoiceCapabilities(treasurer, invoice({ status: "PENDING_APPROVAL" })).canBook).toBe(
      false,
    );
    expect(invoiceCapabilities(revisor, invoice({ status: "BOOKED" }))).toMatchObject({
      canBook: false,
      canSend: false,
      canRequestChanges: false,
      canAllocate: false,
    });
  });
});

describe("invoiceQueue", () => {
  it("sorts each invoice into the section of whoever has to act", () => {
    expect(invoiceQueue(sexm, invoice())).toBe("attest");
    expect(invoiceQueue(triage, invoice())).toBe("elsewhere");
    expect(invoiceQueue(treasurer, invoice({ status: "APPROVED" }))).toBe("export");
    expect(invoiceQueue(treasurer, invoice({ status: "BOOKED" }))).toBe("export");
    expect(invoiceQueue(sexm, invoice({ status: "APPROVED" }))).toBe("elsewhere");
    expect(invoiceQueue(sexm, invoice({ status: "EXPORTED" }))).toBe("done");
  });

  it("puts a split on whoever still has a row to sign", () => {
    const split = invoice({
      status: "PENDING_APPROVAL",
      allocations: [
        { approved: true, viewerMayAttest: false },
        { approved: false, viewerMayAttest: true },
      ],
    });
    expect(invoiceQueue(cafe, split)).toBe("attest");
  });
});

describe("daysUntilDue", () => {
  it("counts whole days, negative once passed", () => {
    expect(daysUntilDue("2026-11-10", "2026-11-07")).toBe(3);
    expect(daysUntilDue("2026-11-10", "2026-11-10")).toBe(0);
    expect(daysUntilDue("2026-11-10", "2026-11-12")).toBe(-2);
    expect(daysUntilDue(null, "2026-11-12")).toBeNull();
  });
});

describe("costTotal", () => {
  it("is the amount to pay without a rounding", () => {
    expect(costTotal(1234_00, null)).toBe(1234_00);
  });

  it("is what the lines came to, so cost and rounding make the amount to pay", () => {
    // Lines of 1 233,56 rounded up to 1 234,00 to pay: +0,44 rounding.
    expect(costTotal(1234_00, 44)).toBe(1233_56);
    expect(costTotal(1234_00, -56)).toBe(1234_56);
  });
});

describe("documentCapabilities", () => {
  it("keeps the Inkorg from a resultatansvarig, whose documents arrive as invoices", () => {
    expect(documentCapabilities(sexm).canSee).toBe(false);
  });

  it("lets triage give out and delete", () => {
    expect(documentCapabilities(triage)).toEqual({
      canSee: true,
      canAssign: true,
      canDelete: true,
    });
  });

  it("shows nothing to somebody with neither", () => {
    expect(documentCapabilities(revisor).canSee).toBe(false);
  });
});

describe("a typed öresutjämning", () => {
  it("is öre under a krona, of either sign", () => {
    expect(parseRounding("0,40")).toBe(40);
    expect(parseRounding(" -0.5 ")).toBe(-50);
    expect(parseRounding("0,99")).toBe(99);
  });

  it("is none when left empty or zero", () => {
    expect(parseRounding("  ")).toBeNull();
    expect(parseRounding("0,00")).toBeNull();
  });

  it("is refused when it is a krona or more, or no number", () => {
    for (const typed of ["1", "-1,00", "abc", "0,4x", "-"])
      expect(parseRounding(typed)).toBeUndefined();
  });
});
