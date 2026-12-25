"use client";

// The utlägg a delivery opens as it is saved: how the purchase was paid, and the utlägg's rows with their cost centres.
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PlainButton } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { FieldGroup } from "@/components/ui/field";
import { IconInvoice } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { optionCard } from "@/components/ui/option-card";
import { PaymentIcon } from "@/components/ui/payment-tag";
import { formatOreKr } from "@/lib/ui/format";
import { cn } from "@/lib/ui/utils";
import type { PaidWith, SplitKey } from "./draft";
import { headerCell, headRow } from "./sheet-style";

export function PaySection({
  cards,
  paidWith,
  returning,
  noCard,
  expenseId,
  onPick,
  onNewExpense,
}: {
  /** What can be chosen. */
  cards: PaidWith[];
  paidWith: PaidWith;
  returning: boolean;
  /** The purchase could make an utlägg, but this person holds no card for one. */
  noCard: boolean;
  /** The utlägg an earlier Spara made, which the rows left go on. */
  expenseId: string | undefined;
  onPick: (p: PaidWith) => void;
  onNewExpense: () => void;
}) {
  const t = useTranslations("stock");
  const tPay = useTranslations("common.payment");
  return expenseId ? (
    <Notice tone="info">
      {t("delivery.continuesExpense")}{" "}
      <Link href={`/expenses/${expenseId}`} className="link">
        {t("delivery.openExpense")}
      </Link>{" "}
      <PlainButton onClick={onNewExpense} className="link">
        {t("delivery.newExpenseInstead")}
      </PlainButton>
    </Notice>
  ) : cards.length > 1 ? (
    // Cards as in the utlägg wizard (expenses/new): the same marks, so the utlägg it makes reads as the same thing.
    <FieldGroup label={t("delivery.paidWith")}>
      <div className="@container">
        <div className="grid gap-2 @xl:auto-cols-fr @xl:grid-flow-col">
          {cards.map((p) => (
            <PlainButton
              key={p}
              onClick={() => onPick(p)}
              className={optionCard(paidWith === p)}
              aria-pressed={paidWith === p}
            >
              <span className="flex items-start gap-2">
                {p === "NONE" ? (
                  <IconInvoice className="mt-0.5 size-4 shrink-0 text-muted" />
                ) : (
                  <PaymentIcon type={p} className="mt-0.5 size-4 shrink-0" />
                )}
                <span className="min-w-0 text-sm font-medium">
                  {p === "NONE" ? t("delivery.paidNone") : tPay(`${p}.label`)}
                </span>
              </span>
              <span className="mt-0.5 block text-xs text-muted">
                {t(`delivery.payHint.${returning && p === "CARD" ? "return" : p}`)}
              </span>
            </PlainButton>
          ))}
        </div>
      </div>
    </FieldGroup>
  ) : returning && noCard ? (
    <Notice tone="info">{t("delivery.payHint.returnNoCard")}</Notice>
  ) : null;
}

/** A row of the utlägg: a drink group, what it comes to, and what was chosen for it. */
export type SplitGroup = {
  key: SplitKey;
  amount: number;
  count: number;
  code: string;
  comment: string;
};

/** The utlägg's rows, laid out as the sheet's tables are. */
export function SplitSection({
  groups,
  labelOf,
  costCenters,
  onPick,
  onComment,
}: {
  groups: SplitGroup[];
  labelOf: (key: SplitKey) => string;
  costCenters: { code: string; name: string }[];
  onPick: (key: SplitKey, code: string) => void;
  onComment: (key: SplitKey, comment: string) => void;
}) {
  const t = useTranslations("stock");
  const ccOptions = costCenters.map((c) => ({
    value: c.code,
    label: `${c.code} - ${c.name}`,
    short: c.code,
  }));
  return (
    <FieldGroup label={t("delivery.split.title")}>
      <div className="overflow-hidden rounded-control border border-border">
        <table className="w-full table-fixed border-collapse text-sm">
          <thead>
            <tr className={headRow}>
              {/* The row's name, then the columns in the order of every other allocation (allocation-editor.tsx):
                    cost centre, comment, amount. */}
              <th className={cn(headerCell, "w-[22%] text-left")}>{t("delivery.split.group")}</th>
              <th className={cn(headerCell, "w-[30%] text-left")}>
                {t("delivery.split.costCenter")}
              </th>
              <th className={cn(headerCell, "text-left")}>{t("delivery.split.comment")}</th>
              <th className={cn(headerCell, "w-[18%] text-right")}>{t("delivery.col.sum")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-divider">
            {groups.map((g) => {
              const label = labelOf(g.key);
              return (
                <tr key={g.key} className="divide-x divide-border">
                  <td className="truncate px-2 py-1.5 align-middle">{label}</td>
                  <td className="p-0 align-middle">
                    <Combobox
                      variant="cell"
                      options={ccOptions}
                      value={g.code}
                      onChange={(v) => onPick(g.key, v)}
                      placeholder={t("delivery.split.pick")}
                      searchPlaceholder={t("delivery.split.search")}
                      aria-label={t("delivery.split.costCenterFor", { group: label })}
                    />
                  </td>
                  <td className="p-0 align-middle">
                    <input
                      type="text"
                      value={g.comment}
                      onChange={(e) => onComment(g.key, e.target.value)}
                      aria-label={t("delivery.split.commentFor", { group: label })}
                      className="block h-9 w-full bg-transparent px-2 text-sm focus-inset"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right align-middle tabular-nums">
                    {formatOreKr(g.amount, { decimals: 2 })}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </FieldGroup>
  );
}
