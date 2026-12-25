// The delivery sheet and the return sheet are one screen the two ways round (delivery-client.tsx). This is what
// both pages load.
import { requireStockPage } from "@/lib/server/stock-page";
import { prisma } from "@/lib/server/db";
import { getStockLevels } from "@/lib/data/stock";
import { userHoldsCard } from "@/lib/data/users";
import { getActiveCostCenters } from "@/lib/data/cost-centers";
import { today } from "@/lib/domain/date";
import DeliveryClient from "./delivery-client";
import type { Direction } from "./draft";

// Gated on managing, unlike the other stock screens: the page only writes to the log.
export async function StockSheetPage({
  params,
  direction,
}: {
  params: Promise<{ stock: string }>;
  direction: Direction;
}) {
  const { user, stock } = await requireStockPage(params, "manage");
  const [products, row, holdsCard, costCenters] = await Promise.all([
    getStockLevels(stock),
    prisma.stock.findUnique({ where: { id: stock }, select: { purchaseMode: true } }),
    userHoldsCard(user.id),
    getActiveCostCenters(),
  ]);
  return (
    <DeliveryClient
      direction={direction}
      products={products}
      // Settled on the server so both renders agree.
      today={today()}
      // Where the purchase is booked on the stock accounts, the delivery is what its utlägg is konterad from, so
      // the sheet can make the utlägg too. The café's purchases are costs, konterade as any other.
      makesExpense={row?.purchaseMode === "CAPITALISED"}
      holdsCard={holdsCard}
      // What the utlägg's rows can be charged to: the active ones, as in the utlägg wizard.
      costCenters={costCenters.map((c) => ({ code: c.code, name: c.name }))}
    />
  );
}
