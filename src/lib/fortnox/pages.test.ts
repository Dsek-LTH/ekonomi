import { beforeEach, describe, expect, it, vi } from "vitest";

// The listings that Fortnox splits into pages. The checks for a voucher or an invoice already made read these.

vi.mock("@/lib/server/db", () => ({ prisma: {} }));
vi.mock("@/lib/server/secrets", () => ({}));

const { findCustomerInvoice, findSupplierInvoice, getSupplier, listSuppliers, listVouchers } =
  await import("./index");

const asked: string[] = [];
/** Fortnox answering with these bodies in turn. */
function pages(...bodies: object[]) {
  const left = [...bodies];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url.replace(/^.*\/3/, ""));
    return new Response(JSON.stringify(left.shift()), { status: 200 });
  });
}
const of = (total: number) => ({ MetaInformation: { "@TotalPages": total } });

beforeEach(() => {
  asked.length = 0;
});

describe("a listing in pages", () => {
  it("reads every page, in order", async () => {
    pages(
      { Vouchers: [{ VoucherSeries: "A", VoucherNumber: 1 }], ...of(3) },
      { Vouchers: [{ VoucherSeries: "A", VoucherNumber: 2 }], ...of(3) },
      { Vouchers: [{ VoucherSeries: "A", VoucherNumber: 3 }], ...of(3) },
    );
    const got = await listVouchers("t", {
      from: "2026-07-01",
      to: "2026-07-31",
      financialYearId: 3,
    });
    expect(got.map((v) => v.number)).toEqual([1, 2, 3]);
    expect(asked).toEqual(
      [1, 2, 3].map(
        (n) => `/vouchers?fromdate=2026-07-01&todate=2026-07-31&financialyear=3&page=${n}`,
      ),
    );
  });

  it("asks once when Fortnox says nothing of pages", async () => {
    pages({ Suppliers: [{ SupplierNumber: "7", Name: "Grossisten" }, { Name: "Utan nummer" }] });
    expect(await listSuppliers("t")).toEqual([
      {
        number: "7",
        name: "Grossisten",
        orgNo: null,
        bankgiro: null,
        plusgiro: null,
        active: true,
      },
    ]);
    expect(asked).toEqual(["/suppliers?limit=500&page=1"]);
  });
});

describe("finding an invoice already in Fortnox", () => {
  const row = (GivenNumber: number, over = {}) => ({
    GivenNumber,
    SupplierNumber: "7",
    InvoiceNumber: "F-1",
    ...over,
  });

  it("finds a supplier's on a later page and asks for no more", async () => {
    pages(
      { SupplierInvoices: [row(1, { InvoiceNumber: "F-10" })], ...of(3) },
      { SupplierInvoices: [row(2, { Cancelled: true }), row(3)], ...of(3) },
    );
    expect(await findSupplierInvoice("t", "7", " F-1 ")).toBe("3");
    expect(asked).toHaveLength(2);
  });

  it("says none when the last page is read", async () => {
    pages({ SupplierInvoices: [], ...of(2) }, { SupplierInvoices: [], ...of(2) });
    expect(await findSupplierInvoice("t", "7", "F-1")).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it("opens a customer's invoice when the list leaves the reference out", async () => {
    pages(
      { Invoices: [{ DocumentNumber: 1, ExternalInvoiceReference1: "other" }], ...of(2) },
      { Invoices: [{ DocumentNumber: 2 }], ...of(2) },
      { Invoice: { ExternalInvoiceReference1: "ours" } },
    );
    expect(await findCustomerInvoice("t", "9", "ours")).toBe("2");
    expect(asked[2]).toBe("/invoices/2");
  });
});

describe("one supplier", () => {
  it("is read as the register reads it", async () => {
    pages({ Supplier: { SupplierNumber: "7", BG: "123-4567", Active: false } });
    expect(await getSupplier("t", "7")).toEqual({
      number: "7",
      name: "7",
      orgNo: null,
      bankgiro: "123-4567",
      plusgiro: null,
      active: false,
    });
  });

  it("is a 404 when Fortnox has none", async () => {
    pages({});
    await expect(getSupplier("t", "7")).rejects.toMatchObject({ status: 404 });
  });
});
