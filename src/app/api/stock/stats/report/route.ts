// Statistik's table as a PDF. Takes the page's own address parameters, so the document covers what is on screen.
import { fail } from "@/lib/api/guard";
import { gateStock } from "@/lib/api/stock-gate";
import { getStockStats } from "@/lib/data/stock-stats";
import { today } from "@/lib/domain/date";
import { readStatsQuery } from "@/lib/server/stock-stats-query";
import { TypstError } from "@/lib/server/typst";
import { buildStockReportDocument } from "@/lib/stock/report-document";
import { renderStockReport } from "@/lib/stock/typst/render";

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const g = await gateStock(sp.get("stock"), "view");
  if (!g.ok) return g.res;

  const { query, inUnits, byProduct } = await readStatsQuery(Object.fromEntries(sp));
  const stats = await getStockStats({ stock: g.stock, ...query });
  const named = (ids: string[], of: { id: string; name: string }[]) =>
    of.filter((o) => ids.includes(o.id)).map((o) => o.name);
  // The days the figures cover: from the first movement where no start was asked for, and never past today.
  const from = stats.points[0].date;
  const to = stats.points[stats.points.length - 1].date;

  const data = buildStockReportDocument({
    stock: g.stock,
    report: stats.report,
    from,
    to,
    created: today(),
    inUnits,
    byProduct,
    filters: {
      groups: named(query.groups, stats.groups),
      tags: query.tags,
      places: named(query.places, stats.places),
    },
  });

  let bytes: Uint8Array;
  try {
    bytes = await renderStockReport(data);
  } catch (e) {
    if (e instanceof TypstError) return fail(502, "stock.reportFailed");
    throw e;
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="lagerrapport-${g.stock}-${from}--${to}.pdf"`,
    },
  });
}
