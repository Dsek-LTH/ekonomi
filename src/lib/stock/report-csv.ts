import { oreToSEK } from "@/lib/domain/money";
import { toCsv } from "@/lib/ui/csv";
import type { ReportFigures, StockReport } from "./report";

/** The report as a sheet: each type's products and its sum, or in the summary the types alone, then the total. */
export function stockReportCsv(
  report: StockReport,
  { inUnits, byProduct, t }: { inUnits: boolean; byProduct: boolean; t: (key: string) => string },
): string {
  const figures = (f: ReportFigures) =>
    report.columns.map((c) => (inUnits ? String(f[c].units) : oreToSEK(f[c].valueOre)));
  // The product's column only where there are products to put in it.
  const row = (group: string, product: string, f: ReportFigures) => [
    group,
    ...(byProduct ? [product] : []),
    ...figures(f),
  ];
  return toCsv([
    [t("group"), ...(byProduct ? [t("product")] : []), ...report.columns.map((c) => t(`col.${c}`))],
    ...report.groups.flatMap((g) => [
      ...(byProduct ? g.products.map((p) => row(g.name, p.name, p.figures)) : []),
      row(g.name, t("total"), g.figures),
    ]),
    row(t("total"), "", report.total),
  ]);
}
