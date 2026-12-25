import { requireStockPage } from "@/lib/server/stock-page";
import { getStockEventName, getStockLog, getStockPlaces, getStockProducts } from "@/lib/data/stock";
import { redirect } from "next/navigation";
import { stockPath } from "@/lib/stock/stocks";
import { isCompleteDate } from "@/lib/domain/date";
import { canViewBookkeeping } from "@/lib/domain/permissions";
import type { StockEntryKind } from "@/lib/domain/types";
import StockLogClient from "./log-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("stockHistory");

// The stock's movements, every filter in the address so a filtered log can be sent on. Statistik is its own page
// (../stats).

type Params = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const list = (v: string | string[] | undefined): string[] =>
  first(v)?.split(",").filter(Boolean) ?? [];
const isDate = (v: unknown): v is string => typeof v === "string" && isCompleteDate(v);

export default async function StockHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ stock: string }>;
  searchParams: Promise<Params>;
}) {
  const { user, stock } = await requireStockPage(params);
  const sp = await searchParams;
  const from = isDate(first(sp.from)) ? (first(sp.from) as string) : undefined;
  const to = isDate(first(sp.to)) ? (first(sp.to) as string) : undefined;

  // Statistik was a view of this page (`?view=stats`) before it became a page of its own: an old link lands there.
  if (first(sp.view) === "stats") {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (k !== "view" && typeof v === "string") p.set(k, v);
    const q = p.toString();
    redirect(stockPath(stock, "/stats") + (q ? `?${q}` : ""));
  }

  const filter = {
    stock,
    productIds: list(sp.product),
    kinds: list(sp.kind) as StockEntryKind[],
    eventId: first(sp.event) || undefined,
    placeIds: list(sp.place),
    from,
    to,
  };
  const [log, products, places, eventName] = await Promise.all([
    getStockLog({ ...filter, take: 500 }),
    getStockProducts(stock),
    getStockPlaces(stock),
    filter.eventId ? getStockEventName(stock, filter.eventId) : null,
  ]);
  return (
    <StockLogClient
      log={log}
      products={products.map(({ id, name }) => ({ id, name }))}
      places={places}
      boardLinked={canViewBookkeeping(user.capabilities)}
      filter={filter}
      eventName={eventName}
    />
  );
}
