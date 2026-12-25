// What Statistik's address asks for. Read by the page and by its PDF, so the two always cover the same thing.
import "server-only";

import { isCompleteDate } from "@/lib/domain/date";
import { getFiscalYear } from "@/lib/server/fiscal-year";

export type StatsParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const list = (v: string | string[] | undefined): string[] =>
  first(v)?.split(",").filter(Boolean) ?? [];
const date = (v: string | string[] | undefined): string | undefined => {
  const s = first(v);
  return s && isCompleteDate(s) ? s : undefined;
};

export async function readStatsQuery(sp: StatsParams) {
  const from = date(sp.from);
  const to = date(sp.to);
  // With no period asked for, the header's räkenskapsår, as Utfall & rapporter opens on.
  const fiscal = await getFiscalYear();
  const year = fiscal ? { fromDate: fiscal.fromDate, toDate: fiscal.toDate } : null;
  const asked = from || to;
  return {
    year,
    /** The table counts units rather than kronor. */
    inUnits: first(sp.unit) === "units",
    /** Every product, rather than the summary by product type. */
    byProduct: first(sp.view) === "products",
    query: {
      from: asked ? from : year?.fromDate,
      to: asked ? to : year?.toDate,
      groups: list(sp.groups),
      tags: list(sp.tags),
      // `place`, as Historik names it, so a link between the two keeps it.
      places: list(sp.place),
    },
  };
}
