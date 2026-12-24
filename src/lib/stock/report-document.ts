// What the stock report's PDF says (typst/stock-report.typ), as finished strings. Pure. In Swedish whatever the
// reader's language, as every document the app draws. Kronor carry their öre here, so the columns add up on paper.
import { formatNumber, formatOreKr } from "@/lib/ui/format";
import type { Quantity, ReportColumn, ReportFigures, StockReport } from "./report";
import type { StockSlug } from "./stocks";

const STOCK_NAME: Record<StockSlug, string> = { alcohol: "Alkohollager", cafe: "Cafélager" };

const HEADING: Record<ReportColumn, string> = {
  opening: "Ingående",
  purchased: "Inköpt",
  consumed: "Förbrukat",
  wasted: "Spill",
  adjusted: "Justeringar",
  closing: "Utgående",
  taken: "Tagit",
  returned: "Tillbaka",
  net: "Netto",
};

export interface StockReportDocument {
  title: string;
  stock: string;
  created: string;
  period: string;
  unit: string;
  /** What the report is narrowed to, one line per filter. Empty for the whole stock. */
  filters: { label: string; value: string }[];
  columns: string[];
  groups: { name: string; figures: string[]; products: { name: string; figures: string[] }[] }[];
  total: string[];
}

export function buildStockReportDocument({
  stock,
  report,
  from,
  to,
  created,
  inUnits,
  byProduct,
  filters,
}: {
  stock: StockSlug;
  report: StockReport;
  from: string;
  to: string;
  created: string;
  inUnits: boolean;
  /** Each product under its type, or the types alone. */
  byProduct: boolean;
  filters: { groups: string[]; tags: string[]; places: string[] };
}): StockReportDocument {
  const text = (q: Quantity) =>
    inUnits
      ? formatNumber(q.units, 0, 0)
      : // The unit is in the heading, once.
        formatOreKr(q.valueOre, { decimals: 2 }).replace(/\s*kr$/, "");
  const cells = (f: ReportFigures) => report.columns.map((c) => text(f[c]));
  return {
    title: "Lagerrapport",
    stock: STOCK_NAME[stock],
    created,
    period: `${from} till ${to}`,
    unit: inUnits ? "Antal (hela enheter)" : "Kronor (inköpsvärde)",
    filters: [
      {
        label: stock === "alcohol" ? "Dryckesslag" : "Produkttyp",
        value: filters.groups.join(", "),
      },
      { label: "Taggar", value: filters.tags.join(", ") },
      { label: "Plats", value: filters.places.join(", ") },
    ].filter((f) => f.value),
    columns: report.columns.map((c) => HEADING[c]),
    groups: report.groups.map((g) => ({
      name: g.name,
      figures: cells(g.figures),
      products: byProduct
        ? g.products.map((p) => ({ name: p.name, figures: cells(p.figures) }))
        : [],
    })),
    total: cells(report.total),
  };
}
