// The gate every page under /stock/[stock] goes through: the segment names one of the fixed stocks, and the
// reader holds the capability for that one, or a place in it.
import "server-only";

import { notFound, redirect } from "next/navigation";
import { canReachStock, type StockLevel } from "@/lib/domain/permissions";
import type { SessionUser } from "@/lib/domain/types";
import { requireUser } from "@/lib/server/current-user";
import { isStockSlug, type StockSlug } from "@/lib/stock/stocks";

export async function requireStockPage(
  params: Promise<{ stock: string }>,
  level: StockLevel = "view",
): Promise<{ user: SessionUser; stock: StockSlug }> {
  const { stock } = await params;
  if (!isStockSlug(stock)) notFound();
  const user = await requireUser();
  if (!canReachStock(user, stock, level)) redirect("/dashboard");
  return { user, stock };
}
