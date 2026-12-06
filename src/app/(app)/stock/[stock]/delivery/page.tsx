import { titled } from "@/lib/server/page-title";
import { StockSheetPage } from "./sheet-page";

export const generateMetadata = titled("stockDelivery");

export default function StockDeliveryPage({ params }: { params: Promise<{ stock: string }> }) {
  return <StockSheetPage params={params} direction="in" />;
}
