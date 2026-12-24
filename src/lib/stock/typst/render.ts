// The stock report's typesetter. Drawn for each download and stored nowhere: it is a view of the log, not evidence.
import "server-only";

import path from "node:path";

import { typeset } from "@/lib/server/typst";
import type { StockReportDocument } from "@/lib/stock/report-document";

const TEMPLATE = path.join(process.cwd(), "src/lib/stock/typst/stock-report.typ");

export const renderStockReport = (data: StockReportDocument): Promise<Uint8Array> =>
  typeset(TEMPLATE, data, "the stock report");
