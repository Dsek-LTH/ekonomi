import { describe, expect, it } from "vitest";
import { buildStockReport } from "./report";
import { stockReportCsv } from "./report-csv";

const report = buildStockReport({
  groups: [{ id: "g", name: "Öl" }],
  products: [{ id: "p", name: 'Ale; "stor"', groupId: "g" }],
  movements: [
    {
      productId: "p",
      kind: "PURCHASE",
      units: 12,
      valueDeltaOre: 12345,
      placeId: null,
      before: false,
    },
  ],
  places: new Set(),
});
const lines = (byProduct: boolean, inUnits: boolean) =>
  stockReportCsv(report, { byProduct, inUnits, t: (k) => k })
    .trim()
    .split("\r\n");

describe("stockReportCsv", () => {
  it("lists the products with their type's sum, quoting what would break the row", () => {
    expect(lines(true, false).slice(1)).toEqual([
      'Öl;"Ale; ""stor""";0,00;123,45;0,00;0,00;0,00;123,45',
      "Öl;total;0,00;123,45;0,00;0,00;0,00;123,45",
      "total;;0,00;123,45;0,00;0,00;0,00;123,45",
    ]);
  });

  it("has no product column in the summary, and whole numbers for units", () => {
    expect(lines(false, true)).toEqual([
      "group;col.opening;col.purchased;col.consumed;col.wasted;col.adjusted;col.closing",
      "Öl;0;12;0;0;0;12",
      "total;0;12;0;0;0;12",
    ]);
  });
});
