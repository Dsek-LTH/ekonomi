"use client";

// A read Systembolaget receipt, checked before its lines go onto the delivery sheet (api/stock/receipt). Each line
// shows the product it was matched to, which a person can change or skip, and where the receipt's price differs from
// the product's, a box to take the new price (ticked: the receipt is the newer figure). Nothing is booked here: the
// lines land in the sheet's draft, and Spara books them as any typed delivery.
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { Notice } from "@/components/ui/notice";
import { IconAlert, IconCheck } from "@/components/ui/icons";
import type { StockLevelDto } from "@/lib/data/stock";
import type { ReadReceipt } from "@/app/api/stock/receipt/route";
import { foldName } from "@/lib/stock/receipt";
import { formatOreKr } from "@/lib/ui/format";
import { cn } from "@/lib/ui/utils";

/** What the sheet is given: counts to add, prices to change, names to learn, and the day the goods came. */
export interface ReceiptApply {
  counts: { productId: string; qty: number }[];
  /** New price with pant and the pant, per product the person chose to update. */
  prices: { productId: string; costPriceOre: number; depositOre: number }[];
  /** The full receiptNames list per product that learnt a new name. */
  names: { productId: string; receiptNames: string[] }[];
  date?: string;
}

/** Skip a line: an option of its own, so "no product" is a choice and not a forgotten one. */
const SKIP = "skip";

export function ReceiptDialog({
  receipt,
  fileUrl,
  products,
  onApply,
  onClose,
}: {
  receipt: ReadReceipt;
  /** The read file, still in the browser, to compare the lines with. */
  fileUrl: string;
  products: StockLevelDto[];
  onApply: (apply: ReceiptApply) => void;
  onClose: () => void;
}) {
  const t = useTranslations("stock.receipt");
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // Per line: the product chosen ("" while unmatched), and whether to take the receipt's price.
  const [chosen, setChosen] = useState<string[]>(() =>
    receipt.matches.map((m) => m.productId ?? ""),
  );
  const [takePrice, setTakePrice] = useState<boolean[]>(() => receipt.lines.map(() => true));

  const options = useMemo(
    () => [
      { value: SKIP, label: t("skip") },
      ...products.map((p) => ({ value: p.id, label: p.name })),
    ],
    [products, t],
  );

  /** The receipt's price for a unit with its pant, which is what a product's price holds. */
  const receiptPrice = (i: number) => receipt.lines[i]!.priceOre + receipt.lines[i]!.depositOre;
  const priceDiffers = (i: number) => {
    const p = byId.get(chosen[i]!);
    return p !== undefined && p.costPriceOre !== receiptPrice(i);
  };

  const unmatched = chosen.filter((c) => c === "").length;
  const taken = chosen.filter((c) => c !== "" && c !== SKIP).length;

  function apply() {
    const counts = new Map<string, number>();
    const prices = new Map<string, { costPriceOre: number; depositOre: number }>();
    const names = new Map<string, string[]>();
    receipt.lines.forEach((line, i) => {
      const id = chosen[i]!;
      const product = byId.get(id);
      if (!product) return;
      counts.set(id, (counts.get(id) ?? 0) + line.qty);
      if (priceDiffers(i) && takePrice[i]) {
        prices.set(id, { costPriceOre: receiptPrice(i), depositOre: line.depositOre });
      }
      // Learnt unless the article number found it (it will again) or the name is known already.
      const known = names.get(id) ?? product.receiptNames;
      if (!line.systembolagetId && !known.some((n) => foldName(n) === foldName(line.name))) {
        names.set(id, [...known, line.name]);
      }
    });
    onApply({
      counts: [...counts].map(([productId, qty]) => ({ productId, qty })),
      prices: [...prices].map(([productId, p]) => ({ productId, ...p })),
      names: [...names].map(([productId, receiptNames]) => ({ productId, receiptNames })),
      date: receipt.date,
    });
  }

  const subtitle = [receipt.orderNumber, receipt.date].filter(Boolean).join(" - ");

  return (
    <Modal label={t("title")} onClose={onClose} className="sm:max-w-3xl">
      <ModalHeader title={t("title")} subtitle={subtitle || undefined} />
      <ModalBody>
        <a href={fileUrl} target="_blank" rel="noreferrer" className="link w-fit text-sm">
          {t("showFile")}
        </a>
        {receipt.kind === "none" ? (
          <Notice tone="warning">{t("noLines")}</Notice>
        ) : receipt.kind === "return" ? (
          <Notice tone="warning">{t("isReturn")}</Notice>
        ) : (
          <>
            {/* Whether the lines add up to what the receipt says it cost: the check that nothing was misread or missed. */}
            {/* The vision model's lines meet the total, or they would not be here, but it reads a photo, not text. */}
            {receipt.source === "vision" && <Notice tone="warning">{t("byVision")}</Notice>}
            {receipt.balanced ? (
              <p className="flex items-center gap-2 text-sm text-success">
                <IconCheck className="size-4" />
                {t("balanced", { total: formatOreKr(receipt.totalOre ?? 0, { decimals: 2 }) })}
              </p>
            ) : (
              <Notice tone="warning">{t("unbalanced")}</Notice>
            )}

            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium">{t("col.line")}</th>
                  <th className="py-2 pr-3 font-medium">{t("col.product")}</th>
                  <th className="py-2 font-medium">{t("col.price")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {receipt.lines.map((line, i) => {
                  const product = byId.get(chosen[i]!);
                  const guess =
                    receipt.matches[i]!.by === "name" &&
                    chosen[i] === receipt.matches[i]!.productId;
                  return (
                    <tr key={i} className="align-top">
                      <td className="py-2 pr-3">
                        <div className="font-medium">{line.name || t("noName")}</div>
                        <div
                          className={cn(
                            "mt-0.5 flex items-center gap-1 text-xs tabular-nums",
                            line.consistent ? "text-muted" : "text-warning",
                          )}
                          title={line.consistent ? undefined : t("inconsistent")}
                        >
                          {!line.consistent && <IconAlert className="size-3.5" />}
                          {t("qtyAt", {
                            qty: line.qty,
                            price: formatOreKr(line.priceOre, { decimals: 2 }),
                          })}
                          {line.depositOre > 0 &&
                            ` + ${t("deposit", { deposit: formatOreKr(line.depositOre, { decimals: 2 }) })}`}
                        </div>
                      </td>
                      <td className="w-[40%] py-2 pr-3">
                        <Combobox
                          size="sm"
                          value={chosen[i]!}
                          onChange={(v) => setChosen((c) => c.map((x, j) => (j === i ? v : x)))}
                          options={options}
                          placeholder={t("pick")}
                          searchPlaceholder={t("search")}
                          aria-label={t("productFor", { name: line.name })}
                          invalid={chosen[i] === ""}
                        />
                        {guess && <div className="mt-1 text-xs text-muted">{t("guess")}</div>}
                      </td>
                      <td className="py-2 text-xs tabular-nums">
                        {product &&
                          (priceDiffers(i) ? (
                            <Checkbox
                              checked={takePrice[i]!}
                              onChange={() =>
                                setTakePrice((c) => c.map((x, j) => (j === i ? !x : x)))
                              }
                              label={t("takePrice", {
                                to: formatOreKr(receiptPrice(i), { decimals: 2 }),
                                from:
                                  product.costPriceOre == null
                                    ? t("unpriced")
                                    : formatOreKr(product.costPriceOre, { decimals: 2 }),
                              })}
                            >
                              <span>
                                {t("newPrice", {
                                  to: formatOreKr(receiptPrice(i), { decimals: 2 }),
                                })}
                                <span className="block text-muted">
                                  {product.costPriceOre == null
                                    ? t("unpriced")
                                    : t("was", {
                                        from: formatOreKr(product.costPriceOre, { decimals: 2 }),
                                      })}
                                </span>
                              </span>
                            </Checkbox>
                          ) : (
                            <span className="text-muted">{t("samePrice")}</span>
                          ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </ModalBody>
      <ModalFooter
        blocker={
          receipt.kind === "sale" && unmatched > 0 ? t("unmatched", { count: unmatched }) : null
        }
      >
        <Button variant="secondary" onClick={onClose}>
          {t("cancel")}
        </Button>
        {receipt.kind === "sale" && (
          <Button onClick={apply} disabled={unmatched > 0 || taken === 0}>
            {t("apply", { count: taken })}
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}
