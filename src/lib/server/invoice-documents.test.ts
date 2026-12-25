import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/storage", () => ({
  getObjectBuffer: vi.fn(async () => ({ bytes: new Uint8Array() })),
}));
vi.mock("@/lib/server/supplier-register", () => ({
  supplierMatcher: vi.fn(async () => () => null),
}));
vi.mock("@/lib/server/invoice-prefill", () => ({ readInvoiceDocument: vi.fn(), SCAN_VERSION: 5 }));
vi.mock("@/lib/server/db", () => ({
  prisma: { supplierInvoiceDocument: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() } },
}));

const prefill = await import("@/lib/server/invoice-prefill");
const { prisma } = await import("@/lib/server/db");
const { readInvoiceScan, scanDocumentNow } = await import("./invoice-documents");

const doc = {
  id: "d1",
  objectKey: "k",
  mimeType: "application/pdf",
  scan: {},
  scannedAt: new Date(),
};

describe("readInvoiceScan", () => {
  it("reads the first document if it was not read before, and keeps it", async () => {
    vi.mocked(prisma.supplierInvoiceDocument.findFirst).mockResolvedValue({
      ...doc,
      scan: null,
      scannedAt: null,
    } as never);
    const read = { v: 5 as const, fields: { amount: 125000, invoiceNumber: "20417" }, where: {} };
    vi.mocked(prefill.readInvoiceDocument).mockResolvedValue(read);

    const reading = await readInvoiceScan("inv1");

    expect(reading.fields).toEqual({ amount: 125000, invoiceNumber: "20417" });
    expect(prisma.supplierInvoiceDocument.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { invoiceId: "inv1" },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      }),
    );
    expect(prisma.supplierInvoiceDocument.update).toHaveBeenCalledTimes(1);
    expect(prisma.supplierInvoiceDocument.update).toHaveBeenCalledWith({
      where: { id: "d1" },
      data: { scan: read, scannedAt: expect.any(Date) },
    });
  });

  it("reads again a scan kept before where its fields are was kept", async () => {
    vi.mocked(prisma.supplierInvoiceDocument.update).mockClear();
    vi.mocked(prisma.supplierInvoiceDocument.findFirst).mockResolvedValue({
      ...doc,
      id: "d1",
      scan: { amount: 999 },
      scannedAt: new Date(),
    } as never);
    const read = { v: 5 as const, fields: { amount: 125000 }, where: {} };
    vi.mocked(prefill.readInvoiceDocument).mockResolvedValue(read);

    expect((await readInvoiceScan("inv1")).fields).toEqual({ amount: 125000 });
    expect(prisma.supplierInvoiceDocument.update).toHaveBeenCalledWith({
      where: { id: "d1" },
      data: { scan: read, scannedAt: expect.any(Date) },
    });
  });
});

describe("readInvoiceScan, with the OCR down", () => {
  it("keeps nothing, and does not ask again at once", async () => {
    vi.mocked(prisma.supplierInvoiceDocument.update).mockClear();
    vi.mocked(prefill.readInvoiceDocument).mockClear();
    vi.mocked(prisma.supplierInvoiceDocument.findFirst).mockResolvedValue({
      ...doc,
      id: "down1",
      scan: null,
      scannedAt: null,
    } as never);
    vi.mocked(prefill.readInvoiceDocument).mockResolvedValue({
      v: 5,
      fields: {},
      where: {},
      unread: true,
    });
    expect((await readInvoiceScan("inv1")).fields).toEqual({});
    await readInvoiceScan("inv1");
    expect(prefill.readInvoiceDocument).toHaveBeenCalledTimes(1);
    expect(prisma.supplierInvoiceDocument.update).not.toHaveBeenCalled();
  });
});

describe("scanDocumentNow", () => {
  it("reads it, tells its steps and keeps what it says", async () => {
    vi.mocked(prisma.supplierInvoiceDocument.updateMany).mockClear();
    const read = { v: 5 as const, fields: { amount: 125000 }, where: {} };
    vi.mocked(prefill.readInvoiceDocument).mockResolvedValue(read);
    const steps: string[] = [];
    await scanDocumentNow(doc, (s) => steps.push(s.step));
    expect(steps).toEqual(["fetch"]);
    expect(prisma.supplierInvoiceDocument.updateMany).toHaveBeenCalledWith({
      where: { id: "d1" },
      data: { scan: read, scannedAt: expect.any(Date) },
    });
  });

  it("leaves what was kept alone when the document gave nothing", async () => {
    vi.mocked(prisma.supplierInvoiceDocument.updateMany).mockClear();
    vi.mocked(prefill.readInvoiceDocument).mockResolvedValue({ v: 5, fields: {}, where: {} });
    await scanDocumentNow(doc);
    expect(prisma.supplierInvoiceDocument.updateMany).not.toHaveBeenCalled();
  });
});
