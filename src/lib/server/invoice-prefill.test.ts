import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { pdfLines } from "./pdf-text";
import { prefillData, readInvoiceDocument } from "./invoice-prefill";
import { ROWS_VERSION } from "./document-rows";

// The whole path of a real invoice: a PDF with a text layer (drawn here with pdf-lib, labels left and values
// far right) read by pdfjs, parsed, and turned into the write that fills the invoice.

async function invoicePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const at = (text: string, x: number, y: number) => page.drawText(text, { x, y, size: 10, font });
  at("Lunds Släpvagnsuthyrning AB", 50, 800);
  at("Org.nr 556677-8899", 50, 785);
  at("Fakturanummer", 350, 760);
  at("20417", 480, 760);
  at("Fakturadatum", 350, 745);
  at("2026-10-20", 480, 745);
  // Another column on the same baseline, as an invoice's customer box beside its dates.
  at("Leveransadress", 50, 745);
  at("Förfallodatum", 350, 730);
  at("2026-11-10", 480, 730);
  at("Kund: D-sektionen inom TLTH, org.nr 845003-2878", 50, 700);
  at("Er referens: SEX01", 50, 685);
  at("Att betala", 350, 400);
  at("1 250,00", 480, 400);
  at("Bankgiro 5050-1055", 50, 100);
  at("OCR 123456789015", 300, 100);
  return doc.save();
}

describe("reading an invoice PDF", () => {
  it("gives its lines in reading order, label and value on one line", async () => {
    const lines = await pdfLines(await invoicePdf());
    expect(lines[0]).toBe("Lunds Släpvagnsuthyrning AB");
    expect(lines).toContain("Att betala 1 250,00");
    expect(lines).toContain("Fakturanummer 20417");
  });

  it("finds the fields", async () => {
    const { fields, where, rows } = await readInvoiceDocument(
      await invoicePdf(),
      "application/pdf",
    );
    expect(rows?.v).toBe(ROWS_VERSION);
    // Each where it is printed: the amount on the line "Att betala 1 250,00", low on the page.
    expect(where.amount?.page).toBe(0);
    expect(where.amount!.y0).toBeGreaterThan(0.45);
    expect(where.amount!.y1).toBeLessThan(0.6);
    expect(Object.keys(where).sort()).toEqual(Object.keys(fields).sort());
    // The invoice date's mark is its label and value, from x 350 of 595, not the column at 50 on the same line.
    expect(where.invoiceDate!.x0).toBeGreaterThan(0.55);
    expect(where.invoiceDate!.x1).toBeGreaterThan(0.85);
    expect(fields).toEqual({
      amount: 125000,
      dueDate: "2026-11-10",
      invoiceNumber: "20417",
      invoiceDate: "2026-10-20",
      bankgiro: "5050-1055",
      ocr: "123456789015",
      supplierOrgNo: "556677-8899",
      ourReference: "SEX01",
      supplierName: "Lunds Släpvagnsuthyrning AB",
    });
  });

  it("reads nothing from something that is not a PDF, and does not throw", async () => {
    // No OCR service here (OCR_URL unset), so neither a broken PDF nor a photo gives anything.
    const nothing = { v: 5, fields: {}, where: {} };
    expect(
      await readInvoiceDocument(new TextEncoder().encode("not a pdf"), "application/pdf"),
    ).toEqual(nothing);
    expect(await readInvoiceDocument(new Uint8Array([1, 2, 3]), "image/jpeg")).toEqual(nothing);
  });
});

describe("prefillData", () => {
  it("fills only what is empty, and says what it filled", () => {
    const data = prefillData(
      { invoiceNumber: "typed-by-hand", amount: null, prefilled: [] },
      {
        invoiceNumber: "20417",
        amount: 125000,
        dueDate: "2026-11-10",
        ourReference: "SEX01",
        yourReference: "Anna Säljare",
      },
    );
    // The printed "Er referens" is ours, their "Vår referens" theirs.
    expect(data).toEqual({
      amount: 125000,
      dueDate: new Date("2026-11-10T00:00:00.000Z"),
      ourReference: "SEX01",
      yourReference: "Anna Säljare",
      prefilled: ["amount", "dueDate", "ourReference", "yourReference"],
    });
  });

  it("names the register's supplier and picks it for the export", () => {
    const supplier = { number: "42", name: "Lunds Släpvagnsuthyrning AB" };
    expect(prefillData({}, { supplierOrgNo: "556677-8899" }, supplier)).toEqual({
      supplierOrgNo: "556677-8899",
      supplierName: "Lunds Släpvagnsuthyrning AB",
      fortnoxSupplierNumber: "42",
      prefilled: ["supplierOrgNo", "supplierName"],
    });
    // With no supplier in the register, the name as printed.
    expect(prefillData({}, { supplierName: "Nya Bryggeriet AB" })).toEqual({
      supplierName: "Nya Bryggeriet AB",
      prefilled: ["supplierName"],
    });
    // A name somebody typed stays, and so does a supplier already picked.
    expect(
      prefillData({ supplierName: "Släpet", fortnoxSupplierNumber: "7" }, {}, supplier),
    ).toEqual({});
  });

  it("is nothing at all when there is nothing to fill", () => {
    expect(prefillData({ amount: 1 }, { amount: 2 })).toEqual({});
  });
});
