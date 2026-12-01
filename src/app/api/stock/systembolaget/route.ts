// A new product's details read off Systembolaget's product page, for the product dialog to start from.
// Fetched here rather than in the browser, which their site does not allow (no CORS).
// Their page, not their API: the API wants a subscription key, the page is public. The page is read
// by shape (lib/stock/systembolaget.ts), so a redesign on their side shows as "could not read it",
// and typing the product in by hand always remains.
import { NextResponse } from "next/server";
import { fail } from "@/lib/api/guard";
import { gateStock } from "@/lib/api/stock-gate";
import {
  parseSystembolagetId,
  readSystembolagetPage,
  systembolagetProductUrl,
} from "@/lib/stock/systembolaget";
import { STOCKS } from "@/lib/stock/stocks";

const TIMEOUT_MS = 8000;

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const g = await gateStock(params.get("stock"), "manage");
  if (!g.ok) return g.res;
  // Only the stock whose products are Systembolaget's.
  if (!STOCKS[g.stock].filesRestaurangrapport) return fail(404, "stock.unknownStock");

  const id = parseSystembolagetId(params.get("q") ?? "");
  const url = id ? systembolagetProductUrl(id) : null;
  if (!id || !url) return fail(422, "stock.systembolagetIdInvalid");

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ekonomi)", Accept: "text/html" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return fail(502, "stock.systembolagetUnavailable");
  }
  if (res.status === 404) return fail(404, "stock.systembolagetNotFound", { values: { id } });
  if (!res.ok) return fail(502, "stock.systembolagetUnavailable");

  const product = readSystembolagetPage(await res.text(), id);
  if (!product) return fail(502, "stock.systembolagetUnreadable");
  return NextResponse.json(product);
}
