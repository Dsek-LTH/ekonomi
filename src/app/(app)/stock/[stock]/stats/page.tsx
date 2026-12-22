import { requireStockPage } from "@/lib/server/stock-page";
import { getStockStats } from "@/lib/data/stock-stats";
import { getFiscalYear } from "@/lib/server/fiscal-year";
import StockStatsClient from "./stats-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("stockStats");

// The stock's figures over a period: its value, what came in and went out. Every filter is in the address, so a view
// can be sent on. The movements behind them are Historik (../history).

type Params = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const list = (v: string | string[] | undefined): string[] =>
  first(v)?.split(",").filter(Boolean) ?? [];
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function StockStatsPage({
  params,
  searchParams,
}: {
  params: Promise<{ stock: string }>;
  searchParams: Promise<Params>;
}) {
  const { stock } = await requireStockPage(params);
  const sp = await searchParams;
  const from = isDate(first(sp.from)) ? (first(sp.from) as string) : undefined;
  const to = isDate(first(sp.to)) ? (first(sp.to) as string) : undefined;
  const groups = list(sp.groups);
  const tags = list(sp.tags);
  // `place`, as Historik names it, so a link between the two keeps it.
  const places = list(sp.place);
  // With no period asked for, the header's räkenskapsår, as Utfall & rapporter opens on.
  const fiscal = await getFiscalYear();
  const year = fiscal ? { fromDate: fiscal.fromDate, toDate: fiscal.toDate } : null;
  const asked = from || to;
  const period = {
    from: asked ? from : year?.fromDate,
    to: asked ? to : year?.toDate,
  };
  const stats = await getStockStats({ stock, ...period, groups, tags, places });
  return (
    <StockStatsClient
      stats={stats}
      from={period.from ?? ""}
      to={period.to ?? ""}
      year={year}
      groups={groups}
      tags={tags}
      places={places}
    />
  );
}
