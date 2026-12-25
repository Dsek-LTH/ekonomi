"use client";

// The read receipt's own parts of the delivery sheet: where to drop one, its lines that are not rows, and whether it
// agrees with the sheet.
import { useState } from "react";
import { useTranslations } from "next-intl";
import { usePickReceipt } from "@/components/receipt/receipt-panel";
import { Button } from "@/components/ui/button";
import { IconCheck, IconUpload } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { formatOreKr } from "@/lib/ui/format";
import { cn } from "@/lib/ui/utils";
import type { HeldReceipt } from "./draft";
import { headerCell, headRow } from "./sheet-style";
import type { ReceiptMarks } from "./use-receipt-marks";

/** Receipt lines that are not rows of the sheet, as a table over it: the line, then what `children` says about it. */
export function ReceiptLines({
  receipt,
  lines,
  marks: { waitKey, lit, lineColour, pointing },
  heading,
  secondHead,
  children: cell,
}: {
  receipt: HeldReceipt;
  lines: number[];
  marks: ReceiptMarks;
  heading: string;
  secondHead: React.ReactNode;
  children: (i: number, line: HeldReceipt["read"]["lines"][number]) => React.ReactNode;
}) {
  const t = useTranslations("stock");
  return (
    <table className="w-full table-fixed border-collapse border-b border-border text-sm">
      <thead>
        <tr className={headRow}>
          <th className={cn(headerCell, "w-[44%] text-left")}>{heading}</th>
          {secondHead}
        </tr>
      </thead>
      <tbody className="divide-y divide-divider">
        {lines.map((i) => {
          const line = receipt.read.lines[i]!;
          return (
            <tr
              key={i}
              data-mark={waitKey(i)}
              className="scroll-my-24 divide-x divide-border transition-colors"
              style={lit(waitKey(i), lineColour(i))}
              {...pointing(waitKey(i))}
            >
              <td
                className="px-2 py-1.5 align-middle"
                style={{ boxShadow: `inset 3px 0 0 ${lineColour(i)}` }}
              >
                <div className="truncate">{line.name || t("receipt.noName")}</div>
                <div className="text-xs tabular-nums text-muted">
                  {t("receipt.qtyAt", {
                    qty: line.qty,
                    price: formatOreKr(line.priceOre, { decimals: 2 }),
                  })}
                </div>
              </td>
              <td className="px-2 py-1.5 align-middle">{cell(i, line)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The receipt's total beside the sheet's: the check that every line made it, at the right price. */
export function ReceiptCheck({
  noLines,
  receiptOre,
  sheetOre,
}: {
  /** Nothing on it could be made out as a purchase. */
  noLines: boolean;
  receiptOre: number | undefined;
  sheetOre: number;
}) {
  const t = useTranslations("stock");
  return noLines ? (
    <Notice tone="warning">{t("receipt.noLines")}</Notice>
  ) : receiptOre === undefined ? (
    <Notice tone="warning">{t("receipt.noTotal")}</Notice>
  ) : receiptOre === sheetOre ? (
    <p className="flex items-center gap-1.5 text-sm text-success">
      <IconCheck className="size-4 shrink-0" />
      {t("receipt.matchesSheet", { total: formatOreKr(receiptOre, { decimals: 2 }) })}
    </p>
  ) : (
    <Notice tone="warning">
      {t("receipt.differsFromSheet", {
        total: formatOreKr(receiptOre, { decimals: 2 }),
        diff: formatOreKr(Math.abs(receiptOre - sheetOre), { decimals: 2 }),
      })}
    </Notice>
  );
}

/** Where a phone's empty sheet says how it fills. */
export function DropZone({
  returning,
  reading,
  onFile,
}: {
  returning: boolean;
  reading: boolean;
  onFile: (file: File) => void;
}) {
  const t = useTranslations("stock");
  const pickReceipt = usePickReceipt();
  /** A file is being dragged over it. */
  const [dropping, setDropping] = useState(false);
  return (
    <div className="p-inset">
      <div
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDropping(false);
          const file = e.dataTransfer.files[0];
          if (file) onFile(file);
        }}
        className={cn(
          "flex flex-col items-center rounded-control border border-dashed px-6 py-6 text-center transition-colors",
          dropping ? "border-action-from/50 bg-accent-soft/40" : "border-border",
        )}
      >
        <p className="text-sm font-medium">
          {returning ? t("receipt.emptyLeadReturn") : t("receipt.emptyLead")}
        </p>
        <p className="mt-1 text-xs text-muted">{t("receipt.emptyHint")}</p>
        <Button variant="secondary" className="mt-3" loading={reading} onClick={pickReceipt}>
          <IconUpload className="size-4" />
          {t("receipt.read")}
        </Button>
      </div>
    </div>
  );
}
