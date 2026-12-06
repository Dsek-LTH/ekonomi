import { requireStockPage } from "@/lib/server/stock-page";
import { prisma } from "@/lib/server/db";
import { getStockLevels } from "@/lib/data/stock";
import { userHoldsCard } from "@/lib/data/users";
import { today } from "@/lib/domain/date";
import DeliveryClient from "./delivery-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("stockDelivery");

// Gated on managing, unlike the other stock screens: the page only writes to the log.
export default async function StockDeliveryPage({
  params,
}: {
  params: Promise<{ stock: string }>;
}) {
  const { user, stock } = await requireStockPage(params, "manage");
  const [products, row, holdsCard] = await Promise.all([
    getStockLevels(stock),
    prisma.stock.findUnique({ where: { id: stock }, select: { purchaseMode: true } }),
    userHoldsCard(user.id),
  ]);
  return (
    <DeliveryClient
      products={products}
      // Settled on the server so both renders agree.
      today={today()}
      // Where the purchase is booked on the stock accounts, the delivery is what its utlägg is konterad from, so
      // the sheet can make the utlägg too. The café's purchases are costs, konterade as any other.
      makesExpense={row?.purchaseMode === "CAPITALISED"}
      holdsCard={holdsCard}
    />
  );
}
