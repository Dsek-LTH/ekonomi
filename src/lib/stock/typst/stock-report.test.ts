import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildStockReport } from "../report";
import { buildStockReportDocument } from "../report-document";
import { renderStockReport } from "./render";

const documentOf = (count: number, inUnits = false, byProduct = true) =>
  buildStockReportDocument({
    stock: "alcohol",
    report: buildStockReport({
      groups: [{ id: "g", name: "Öl" }],
      products: Array.from({ length: count }, (_, i) => ({
        id: `p${i}`,
        name: `#Öl *${i}* [33 cl]`,
        groupId: "g",
      })),
      movements: Array.from({ length: count }, (_, i) => ({
        productId: `p${i}`,
        kind: "PURCHASE" as const,
        units: 1200,
        valueDeltaOre: 123450,
        placeId: null,
        before: false,
      })),
      places: new Set(),
    }),
    from: "2026-01-01",
    to: "2026-12-23",
    created: "2026-12-23",
    inUnits,
    byProduct,
    filters: { groups: ["Öl"], tags: [], places: [] },
  });

describe("the stock report's document", () => {
  it("says only the filters that are on, and carries kronor with their öre", () => {
    const d = documentOf(2);
    expect(d.filters).toEqual([{ label: "Dryckesslag", value: "Öl" }]);
    expect(d.total.at(-1)?.replace(/\s/g, " ")).toBe("2 469,00");
    expect(documentOf(1, true).total.at(-1)?.replace(/\s/g, " ")).toBe("1 200");
  });

  it("lists the products only when asked for them, with the same total", () => {
    const summary = documentOf(3, false, false);
    expect(summary.groups.map((g) => g.products.length)).toEqual([0]);
    expect(summary.total).toEqual(documentOf(3).total);
  });

  it("typesets on landscape pages, as many as it takes", async () => {
    const one = await PDFDocument.load(await renderStockReport(documentOf(3)));
    expect(one.getPageCount()).toBe(1);
    expect(one.getPage(0).getWidth()).toBeGreaterThan(one.getPage(0).getHeight());
    const many = await PDFDocument.load(await renderStockReport(documentOf(90)));
    expect(many.getPageCount()).toBeGreaterThan(1);
  });

  it("typesets a period in which nothing happened", async () => {
    const doc = await PDFDocument.load(await renderStockReport(documentOf(0)));
    expect(doc.getPageCount()).toBe(1);
  });
});
