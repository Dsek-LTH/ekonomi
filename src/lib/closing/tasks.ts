import type { ClosingArea, ClosingStage } from "@/lib/domain/types";
import type { StockSlug } from "@/lib/stock/stocks";
import type { ReviewPass } from "./review";

/** The app's own tasks, in the order their cards are shown. */
export const CLOSING_AREAS: readonly ClosingArea[] = [
  "EXPENSES",
  "CARDS",
  "SUPPLIER_INVOICES",
  "INCOME",
  "BOARD",
  "STOCK",
  "RECONCILIATION",
  "REVIEW",
];

export const CLOSING_STAGES = ["TODO", "DOING", "DONE"] as const satisfies readonly ClosingStage[];

/** What can be left in an area, each a message under `closing.part`. */
export type PartKey =
  | "attest"
  | "returned"
  | "book"
  | "export"
  | "purchases"
  | "inbox"
  | "zettleBook"
  | "zettleExport"
  | "swishBook"
  | "swishExport"
  | "boardToInvoice"
  | "boardUnsent"
  | "stocktake"
  | "stockDays"
  | "stockCorrections"
  | "stockOff"
  | "sync"
  | "accountsOpen"
  | "accountsChanged"
  | "vouchersUnreviewed"
  | "vouchersChanged"
  | "vouchersQuestion";

/** One kind of thing left, and the list that shows those and no others. Information: it never sets a stage. */
export interface AreaPart {
  key: PartKey;
  count: number;
  href: string;
  /** Which stock, for the parts that are one stock's. */
  stock?: StockSlug;
  /** Whose review, for the parts that are one pass's. */
  pass?: ReviewPass;
}
