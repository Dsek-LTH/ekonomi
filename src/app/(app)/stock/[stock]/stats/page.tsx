import { requireStockPage } from "@/lib/server/stock-page";
import { getStockStats } from "@/lib/data/stock-stats";
import { readStatsQuery, type StatsParams } from "@/lib/server/stock-stats-query";
import StockStatsClient from "./stats-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("stockStats");

// The stock's figures over a period: its value, and per product what came in and went out. Every filter is in the
// address, so a view can be sent on. The movements behind them are Historik (../history).
export default async function StockStatsPage({
  params,
  searchParams,
}: {
  params: Promise<{ stock: string }>;
  searchParams: Promise<StatsParams>;
}) {
  const { stock } = await requireStockPage(params);
  const { query, year, inUnits, byProduct } = await readStatsQuery(await searchParams);
  const stats = await getStockStats({ stock, ...query });
  return (
    <StockStatsClient
      stats={stats}
      from={query.from ?? ""}
      to={query.to ?? ""}
      year={year}
      groups={query.groups}
      tags={query.tags}
      places={query.places}
      inUnits={inUnits}
      byProduct={byProduct}
    />
  );
}
