// The log read as things that happened: a delivery, a night, a stocktake, each with the products it moved. The ledger
// has a line per product, so a delivery of eight products was eight rows repeating one day, one person and one utlägg.
import type { StockLogRowDto } from "@/lib/data/stock";
import { LEVELS } from "./levels";

export interface StockLogGroup {
  id: string;
  /** What the lines share: the first of them, the newest. */
  head: StockLogRowDto;
  lines: StockLogRowDto[];
  valueDeltaOre: number;
  /** Everybody who wrote a line of it down, once each. A night is often booked by several. */
  actorNames: string[];
}

/** A night is one thing whatever day its lines were written. Anything else is one where all it says is the same. */
const keyOf = (r: StockLogRowDto): string =>
  r.eventId
    ? `event|${r.eventId}`
    : JSON.stringify([
        r.kind,
        r.occurredAt,
        r.recordedAt,
        r.actorName,
        r.expenseId,
        r.note,
        r.placeName,
        r.memberId,
      ]);

/** The log's lines gathered into what happened, in the order the first line of each arrives. */
export function groupLog(rows: readonly StockLogRowDto[]): StockLogGroup[] {
  const groups = new Map<string, StockLogGroup>();
  for (const r of rows) {
    const key = keyOf(r);
    let g = groups.get(key);
    if (!g) {
      g = { id: r.id, head: r, lines: [], valueDeltaOre: 0, actorNames: [] };
      groups.set(key, g);
    }
    g.lines.push(r);
    g.valueDeltaOre += r.valueDeltaOre;
    if (!g.actorNames.includes(r.actorName)) g.actorNames.push(r.actorName);
  }
  return [...groups.values()];
}

/** How many a line moved. A pub spill moves no stock, so its count is its own. */
export const movedQty = (r: Pick<StockLogRowDto, "kind" | "units" | "spilledQty">): number =>
  r.kind === "WASTE" ? -r.spilledQty : r.units;

/** The opened bottles' levels any of these lines changed, fullest first. */
export const changedLevels = (lines: readonly Pick<StockLogRowDto, "open">[]) =>
  LEVELS.filter((level) => lines.some((line) => line.open[level] !== 0));
