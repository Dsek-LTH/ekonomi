import "server-only";

// Period figures over the same movement log the list reads (shelf value is the sum of movements, no snapshot
// table). Pricing: lib/stock/value.ts.
import { prisma } from "@/lib/server/db";
import { getStockGroups, getStockLevels, type StockLevelDto } from "./stock";
import type { DrinkCategory } from "@/lib/domain/types";
import { buildStockReport, type StockReport } from "@/lib/stock/report";
import { hasTag } from "@/lib/stock/tags";
import { stockholmDay, today } from "@/lib/domain/date";
import { STOCKS, type StockSlug } from "@/lib/stock/stocks";

/** What the screen narrowed itself to. Nothing set means the whole shelf, all of time. */
interface StockStatsQuery {
  stock: StockSlug;
  /** Inclusive, `YYYY-MM-DD`. Absent means "since the first movement". */
  from?: string;
  /** Inclusive. Absent, or later than today, means today. */
  to?: string;
  /** Product types, by group id. */
  groups?: string[];
  tags?: string[];
  /** Places, by id: narrows what went out to what they took. In a stock without places, ignored. */
  places?: string[];
}

export interface ValuePoint {
  date: string;
  /** Öre, cumulative, one per product type (group id). Zero where that type held nothing. */
  byGroup: Record<string, number>;
  totalOre: number;
}

/** A product type, as the charts name and colour it. */
export interface StatsGroup {
  id: string;
  name: string;
  /** The drink type it stands for, where it stands for one: what gives it its familiar colour. */
  category?: DrinkCategory;
}

/** What one place took and brought back in the period, over the products the filter keeps. Both positive. */
export interface PlaceTotals {
  id: string;
  name: string;
  /** The cost centre it is charged to, or null for the stock's own consumption cost centre. */
  costCenterCode: string | null;
  taken: { units: number; valueOre: number };
  returned: { units: number; valueOre: number };
}

export interface StockStats {
  /** The stock's product types, in the order every chart stacks and lists them. */
  groups: StatsGroup[];
  points: ValuePoint[];
  /** What the shelf of the products the filter keeps was worth at the end of the period. */
  valueOre: number;
  /** Per product what came in and went out, or, narrowed to places, what those took. */
  report: StockReport;
  /** Every place of a stock with places, with what it took in the period. Empty in a stock without them. */
  places: PlaceTotals[];
  /** Every tag any product carries, not only those surviving the filter, or narrowing would leave nothing to widen with. */
  tags: string[];
  /** The day the shelf's value is true on, when the period ended before today. Null means now. */
  asOf: string | null;
  /** The whole shelf, whatever the filter says. */
  wholeShelfOre: number;
}

/** The calendar day a movement belongs to, in Stockholm, not UTC (UTC "now" is yesterday for two hours of every Swedish evening; lib/domain/date.ts). */
const day = (d: Date): string => stockholmDay.format(d);

export async function getStockStats(q: StockStatsQuery): Promise<StockStats> {
  // Never past today: a räkenskapsår runs to its last day, and the shelf has no movements yet beyond now.
  const now = today();
  const to = q.to && q.to < now ? q.to : now;
  const usesPlaces = STOCKS[q.stock].usesPlaces;
  const [levels, groupRows, placeRows] = await Promise.all([
    getStockLevels(q.stock, to),
    getStockGroups(q.stock),
    usesPlaces
      ? prisma.stockPlace.findMany({
          where: { stockId: q.stock },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: { id: true, name: true, archived: true, costCenter: { select: { code: true } } },
        })
      : [],
  ]);
  // Only places that exist in this stock narrow anything, so a stale id in the address cannot empty the page.
  const narrowedTo = new Set((q.places ?? []).filter((id) => placeRows.some((p) => p.id === id)));
  const groups: StatsGroup[] = groupRows.map((g) => ({
    id: g.id,
    name: g.name,
    category: g.category ?? undefined,
  }));
  const zero = (): Record<string, number> => Object.fromEntries(groups.map((g) => [g.id, 0]));

  const chosen = (p: StockLevelDto): boolean =>
    (!q.groups?.length || q.groups.includes(p.groupId)) &&
    (!q.tags?.length || q.tags.some((tag) => hasTag(p.tags, tag)));

  const kept = levels.filter(chosen);
  const keptIds = new Set(kept.map((p) => p.id));
  const groupOf = new Map(kept.map((p) => [p.id, p.groupId]));

  // Every movement up to the end of the period, before `from` as well as after: the opening value is everything earlier.
  const entries = keptIds.size
    ? await prisma.stockEntry.findMany({
        where: { productId: { in: [...keptIds] }, occurredAt: { lte: new Date(to) } },
        orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
        select: {
          productId: true,
          kind: true,
          units: true,
          valueDeltaOre: true,
          occurredAt: true,
          placeId: true,
        },
      })
    : [];

  const running = zero();
  const byPlace = new Map<string, Omit<PlaceTotals, "id" | "name" | "costCenterCode">>();

  /** End-of-day shelf value on each day something happened, and the value going into the window. */
  const closes = new Map<string, Record<string, number>>();
  let opening = zero();

  for (const e of entries) {
    const group = groupOf.get(e.productId);
    if (!group) continue;
    const date = day(e.occurredAt);
    if (q.from && date < q.from) {
      running[group] += e.valueDeltaOre;
      opening = { ...running };
      continue;
    }

    running[group] += e.valueDeltaOre;
    closes.set(date, { ...running });

    // Only moves carry a place: an ISSUE to it (taken), a RETURN from it (brought back).
    if (e.placeId && (e.kind === "ISSUE" || e.kind === "RETURN")) {
      const totals = byPlace.get(e.placeId) ?? {
        taken: { units: 0, valueOre: 0 },
        returned: { units: 0, valueOre: 0 },
      };
      const side = e.kind === "ISSUE" ? totals.taken : totals.returned;
      side.units += Math.abs(e.units);
      side.valueOre += Math.abs(e.valueDeltaOre);
      byPlace.set(e.placeId, totals);
    }
  }

  /**
   * A point per calendar day, carrying the last close forward (skipping idle days distorts the date spacing).
   * Long periods are sampled every nth day, always keeping the last, to bound the payload.
   */
  const first = q.from ?? [...closes.keys()][0] ?? to;
  const points: ValuePoint[] = [];
  const cursor = new Date(`${first}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  const days = Math.max(1, Math.round((end.getTime() - cursor.getTime()) / 86_400_000) + 1);
  const every = Math.ceil(days / 420);
  let carried = opening;
  for (let i = 0; i < days; i++) {
    const date = day(cursor);
    carried = closes.get(date) ?? carried;
    if (i % every === 0 || i === days - 1) {
      const byGroup = { ...carried };
      points.push({
        date,
        byGroup,
        totalOre: groups.reduce((sum, g) => sum + (byGroup[g.id] ?? 0), 0),
      });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const report = buildStockReport({
    groups,
    products: kept,
    movements: entries.map((e) => ({
      productId: e.productId,
      kind: e.kind,
      units: e.units,
      valueDeltaOre: e.valueDeltaOre,
      placeId: e.placeId,
      before: q.from !== undefined && day(e.occurredAt) < q.from,
    })),
    places: narrowedTo,
  });

  const empty = () => ({ units: 0, valueOre: 0 });
  // An archived place still shows while it has something in the period: the bill is still its.
  const places: PlaceTotals[] = placeRows
    .filter((p) => !p.archived || byPlace.has(p.id))
    .map((p) => ({
      id: p.id,
      name: p.name,
      costCenterCode: p.costCenter?.code ?? null,
      taken: byPlace.get(p.id)?.taken ?? empty(),
      returned: byPlace.get(p.id)?.returned ?? empty(),
    }));
  return {
    groups,
    points,
    valueOre: kept.reduce((sum, p) => sum + p.onHand.valueOre, 0),
    report,
    places,
    tags: [...new Set(levels.flatMap((p) => p.tags))].sort((a, b) => a.localeCompare(b, "sv")),
    asOf: to < now ? to : null,
    wholeShelfOre: levels.reduce((sum, p) => sum + p.onHand.valueOre, 0),
  };
}
