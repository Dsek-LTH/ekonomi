"use client";

// What was read off a levfaktura's documents, marked where it is printed (lib/server/invoice-prefill.ts keeps where).
// Each field read has a colour of the chart palette, its mark is a wash of it on the document, and pointing at either
// picks out the other: the field lights in its colour, the mark is drawn strong while the rest fade. As the delivery
// sheet does with a receipt's lines (stock/[stock]/delivery).
import { cn } from "@/lib/ui/utils";
import { useState, type CSSProperties } from "react";
import { seriesColor } from "@/lib/ui/chart-colors";
import type { ViewerMark } from "@/components/receipt/receipt-viewer";
import type { SupplierInvoiceView } from "@/lib/data/supplier-invoices";

type Where = SupplierInvoiceView["documents"][number]["where"];
export type ScanField = keyof Where;

/** In the order the fields are on the pages, so neighbours on the form differ in colour. */
const ORDER: ScanField[] = [
  "supplierName",
  "supplierOrgNo",
  "amount",
  "rounding",
  "invoiceDate",
  "dueDate",
  "invoiceNumber",
  "ocr",
  "ourReference",
  "yourReference",
  "bankgiro",
  "plusgiro",
];

const colourOf = (f: ScanField) => seriesColor(ORDER.indexOf(f));

export interface ScanMarks {
  /** The marks to draw on one document. */
  marksFor: (where: Where) => ViewerMark[];
  /** Props for a form field's wrapper: pointing at it picks out its mark, and it lights while its mark is pointed at. */
  target: (field: ScanField) => {
    "data-scan"?: ScanField;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
    className?: string;
    style?: CSSProperties;
  };
}

/** Marks for the documents shown: an invoice's, or the one open in the Inkorg. */
export function useScanMarks(documents: readonly { where: Where }[]): ScanMarks {
  const [pointed, setPointed] = useState<ScanField | null>(null);
  const read = new Set(documents.flatMap((d) => Object.keys(d.where) as ScanField[]));
  const leave = (f: ScanField) => setPointed((p) => (p === f ? null : p));

  return {
    marksFor: (where) =>
      (Object.entries(where) as [ScanField, NonNullable<Where[ScanField]>][]).map(([f, m]) => ({
        key: f,
        ...m,
        color: colourOf(f),
        strong: pointed === f,
        onHover: (over) => {
          if (!over) return leave(f);
          setPointed(f);
          // The field may be out of sight on a long form, or under the panel on a phone.
          document
            .querySelector(`[data-scan="${f}"]`)
            ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        },
      })),
    target: (f) =>
      read.has(f)
        ? {
            "data-scan": f,
            onMouseEnter: () => setPointed(f),
            onMouseLeave: () => leave(f),
            // Lit on the control's own outline, in its mark's colour: the box it is typed in, not the cell around it.
            className: cn(
              "scroll-my-24 [&_.border-border-control]:transition-[border-color,box-shadow]",
              pointed === f &&
                "[&_.border-border-control]:border-(--scan) [&_.border-border-control]:ring-1 [&_.border-border-control]:ring-(--scan)",
            ),
            style: pointed === f ? ({ "--scan": colourOf(f) } as CSSProperties) : undefined,
          }
        : {},
  };
}
