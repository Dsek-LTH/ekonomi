import { titled } from "@/lib/server/page-title";
import { StockSheetPage } from "../delivery/sheet-page";

export const generateMetadata = titled("stockReturn");

// Goods back to the seller for a refund: the delivery sheet the other way round.
export default function StockReturnPage({ params }: { params: Promise<{ stock: string }> }) {
  return <StockSheetPage params={params} direction="return" />;
}
