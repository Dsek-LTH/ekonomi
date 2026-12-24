// The stock's period report: per product, what it held going in, what happened to it, and what it holds going out.
// Every movement lands in exactly one column with its own sign, so a line adds up: opening + the four = closing.
// Pure over plain data. Read by Statistik and its PDF (lib/stock/report-document.ts).
import type { StockEntryKind } from "@/lib/domain/types";

/** The shelf's columns, in the order they add up. */
export const SHELF_COLUMNS = [
  "opening",
  "purchased",
  "consumed",
  "wasted",
  "adjusted",
  "closing",
] as const;
/** The columns when the report is narrowed to places, which hold nothing: what they took, brought back, and the difference. */
export const PLACE_COLUMNS = ["taken", "returned", "net"] as const;

export type ReportColumn = (typeof SHELF_COLUMNS)[number] | (typeof PLACE_COLUMNS)[number];

/** Whole units (cans, sealed bottles) and what they are worth at cost. */
export interface Quantity {
  units: number;
  valueOre: number;
}

export type ReportFigures = Record<ReportColumn, Quantity>;

interface ReportProduct {
  id: string;
  name: string;
  figures: ReportFigures;
}

interface ReportGroup {
  id: string;
  name: string;
  figures: ReportFigures;
  products: ReportProduct[];
}

export interface StockReport {
  columns: readonly ReportColumn[];
  groups: ReportGroup[];
  total: ReportFigures;
}

export interface ReportMovement {
  productId: string;
  kind: StockEntryKind;
  units: number;
  valueDeltaOre: number;
  placeId: string | null;
  /** Before the period: part of what it opened with. */
  before: boolean;
}

/**
 * Which column a movement belongs in. A checkout and its return share one, so a crate that went out and came home is
 * nothing. A WASTE moves nothing (its stock left at the checkout), so only spill in the cellar shows as spill.
 */
function columnOf(kind: StockEntryKind): "purchased" | "consumed" | "wasted" | "adjusted" {
  switch (kind) {
    case "PURCHASE":
    case "SUPPLIER_RETURN":
      return "purchased";
    case "CHECKOUT":
    case "RETURN":
    case "ISSUE":
    case "WITHDRAWAL":
      return "consumed";
    case "WASTE":
    case "SPOILAGE":
      return "wasted";
    case "COUNT":
    case "CORRECTION":
      return "adjusted";
  }
}

const ALL_COLUMNS: readonly ReportColumn[] = [...SHELF_COLUMNS, ...PLACE_COLUMNS];

const noFigures = (): ReportFigures =>
  Object.fromEntries(ALL_COLUMNS.map((c) => [c, { units: 0, valueOre: 0 }])) as ReportFigures;

function add(to: Quantity, units: number, valueOre: number) {
  to.units += units;
  to.valueOre += valueOre;
}

function sumFigures(lines: readonly { figures: ReportFigures }[]): ReportFigures {
  const sum = noFigures();
  for (const { figures } of lines)
    for (const c of ALL_COLUMNS) add(sum[c], figures[c].units, figures[c].valueOre);
  return sum;
}

/** `places` narrows the report to what those places took. Lines with nothing to say are left out. */
export function buildStockReport({
  groups,
  products,
  movements,
  places,
}: {
  groups: readonly { id: string; name: string }[];
  products: readonly { id: string; name: string; groupId: string }[];
  movements: readonly ReportMovement[];
  places: ReadonlySet<string>;
}): StockReport {
  const columns = places.size > 0 ? PLACE_COLUMNS : SHELF_COLUMNS;
  const lines = new Map(products.map((p) => [p.id, noFigures()]));

  for (const m of movements) {
    const line = lines.get(m.productId);
    if (!line) continue;
    add(line.closing, m.units, m.valueDeltaOre);
    if (m.before) {
      add(line.opening, m.units, m.valueDeltaOre);
      continue;
    }
    add(line[columnOf(m.kind)], m.units, m.valueDeltaOre);

    // Only moves carry a place: an ISSUE to it, a RETURN from it. Both read as positive, and net is one less the other.
    if (!m.placeId || !places.has(m.placeId)) continue;
    if (m.kind === "ISSUE") add(line.taken, 0 - m.units, 0 - m.valueDeltaOre);
    else if (m.kind === "RETURN") add(line.returned, m.units, m.valueDeltaOre);
    else continue;
    add(line.net, 0 - m.units, 0 - m.valueDeltaOre);
  }

  const says = (f: ReportFigures) => columns.some((c) => f[c].units !== 0 || f[c].valueOre !== 0);
  const kept = groups
    .map((g) => {
      const own = products
        .filter((p) => p.groupId === g.id)
        .map((p) => ({ id: p.id, name: p.name, figures: lines.get(p.id)! }))
        .filter((p) => says(p.figures))
        .sort((a, b) => a.name.localeCompare(b.name, "sv"));
      return { id: g.id, name: g.name, figures: sumFigures(own), products: own };
    })
    .filter((g) => g.products.length > 0);

  return { columns, groups: kept, total: sumFigures(kept) };
}
