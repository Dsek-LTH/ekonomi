"use client";

import { useMemo } from "react";
import { useProgressRouter } from "@/components/shell/route-progress";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Card, CardHeader } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { EmptyNote } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { IconX } from "@/components/ui/icons";
import { TableScroll } from "@/components/ui/table-scroll";
import {
  codeOfKey,
  joinSnapshots,
  sheetTotals,
  type JoinedAccount,
  type JoinedSheet,
  type Snapshot,
} from "@/lib/budget/compare";
import { fmt, fmtScalar, fmtSigned } from "../[budgetId]/budget-helpers";
import { cn } from "@/lib/ui/utils";
import { HEAD_ROW, NUM, TD, TH } from "@/lib/ui/table-style";

type Unit = "ore" | "scalar";

// Spreadsheet notation (whole kronor, no unit), not `Amount`: it must read like /budget/[id].
// A variable is not öre but whatever it means (a headcount, a ratio), so it is printed as it stands.
function Cell({
  value,
  unit = "ore",
  className,
}: {
  value: number | undefined;
  unit?: Unit;
  className?: string;
}) {
  const show = unit === "scalar" ? fmtScalar : fmt;
  return (
    <td className={cn(TD, NUM, className)}>
      {value !== undefined ? show(value) : <span className="text-muted">-</span>}
    </td>
  );
}

// Only meaningful between exactly two columns.
function Diff({
  values,
  unit = "ore",
  className,
}: {
  values: (number | undefined)[];
  unit?: Unit;
  className?: string;
}) {
  const diff = (values[1] ?? 0) - (values[0] ?? 0);
  if (diff === 0) return <td className={cn(TD, NUM, "text-muted", className)}>-</td>;
  return (
    <td className={cn(TD, NUM, diff > 0 ? "text-success" : "text-danger", className)}>
      {unit === "scalar" ? `${diff > 0 ? "+" : ""}${fmtScalar(diff)}` : fmtSigned(diff)}
    </td>
  );
}

export function CompareClient({
  ids,
  snapshots,
  options,
}: {
  ids: string[];
  snapshots: Snapshot[];
  options: { value: string; label: string }[];
}) {
  const router = useProgressRouter();
  const t = useTranslations("budget.compare");

  const setIds = (next: string[]) =>
    router.replace(next.length ? `/budget/compare?b=${next.join(",")}` : "/budget/compare");

  const joined = useMemo(() => joinSnapshots(snapshots), [snapshots]);
  const n = snapshots.length;
  const showDiff = n === 2;
  const cols = 1 + n + (showDiff ? 1 : 0);

  return (
    <PageShell title={t("title")} back="/budget" width="content">
      <Card>
        <CardHeader
          title={t("included")}
          action={
            <Combobox
              options={options}
              value=""
              onChange={(v) => v && setIds([...ids, v])}
              placeholder={t("addBudget")}
              searchPlaceholder={t("searchBudget")}
              emptyText={t("noMoreBudgets")}
              aria-label={t("addBudgetAria")}
              className="w-64"
            />
          }
        />
        {n < 2 ? (
          <EmptyNote>{t("pickTwo")}</EmptyNote>
        ) : (
          <TableScroll minWidth="min-w-[38rem]">
            <table className="w-full text-sm">
              <thead>
                <tr className={HEAD_ROW}>
                  <th className={TH}>{t("colRow")}</th>
                  {snapshots.map((s) => (
                    <th key={s.id} className={cn(TH, "text-right")}>
                      <span className="inline-flex items-center gap-1">
                        {s.label}
                        <IconButton
                          label={t("removeFromComparison", {
                            label: s.label,
                          })}
                          tone="danger"
                          onClick={() =>
                            setIds(snapshots.map((o) => o.id).filter((id) => id !== s.id))
                          }
                        >
                          <IconX className="size-3.5" />
                        </IconButton>
                      </span>
                    </th>
                  ))}
                  {showDiff && <th className={cn(TH, NUM)}>{t("difference")}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {joined.vars.length > 0 && (
                  <>
                    <SectionHeader label={t("variables")} cols={cols} />
                    {joined.vars.map((v) => (
                      <tr
                        key={v.name}
                        className={cn("hover:bg-hover", differs(v.values) && "bg-warning/5")}
                      >
                        <td className="h-10 px-4 py-2 font-mono text-xs font-semibold">{v.name}</td>
                        {v.values.map((value, i) => (
                          <Cell key={i} value={value} unit="scalar" />
                        ))}
                        {showDiff && <Diff values={v.values} unit="scalar" />}
                      </tr>
                    ))}
                  </>
                )}

                {joined.sheets.map((sheet) => (
                  <SheetRows key={sheet.key} sheet={sheet} n={n} cols={cols} showDiff={showDiff} />
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Card>
    </PageShell>
  );
}

const differs = (values: (number | undefined)[]) => values.some((v) => v !== values[0]);

function SectionHeader({ label, cols }: { label: string; cols: number }) {
  return (
    <tr className="bg-surface">
      <td colSpan={cols} className="px-4 py-2 text-xs font-medium text-muted">
        {label}
      </td>
    </tr>
  );
}

function SheetRows({
  sheet,
  n,
  cols,
  showDiff,
}: {
  sheet: JoinedSheet;
  n: number;
  cols: number;
  showDiff: boolean;
}) {
  const t = useTranslations("budget.compare");
  // The result (income - cost) per side, the one sheet-level figure comparable across sides.
  const results = Array.from({ length: n }, (_, i) => sheetTotals(sheet, i).result);
  const label = codeOfKey(sheet.key) === null ? sheet.name : `${sheet.key} - ${sheet.name}`;

  return (
    <>
      <SectionHeader label={label} cols={cols} />
      <tr className="font-semibold">
        <td className="h-10 px-4 py-2">{t("result")}</td>
        {results.map((v, i) => (
          <Cell key={i} value={sheet.present[i] ? v : undefined} />
        ))}
        {showDiff && <Diff values={results} />}
      </tr>
      {sheet.accounts.map((account) => (
        <AccountRows key={account.code} account={account} showDiff={showDiff} />
      ))}
    </>
  );
}

function AccountRows({ account, showDiff }: { account: JoinedAccount; showDiff: boolean }) {
  return (
    <>
      <tr className={cn("bg-surface", differs(account.totals) && "bg-warning/5")}>
        <td className="h-10 px-4 py-2 pl-8">
          <span className="mr-2 font-mono text-xs font-semibold text-muted">{account.code}</span>
          {account.name}
        </td>
        {account.totals.map((v, i) => (
          <Cell key={i} value={v} className="font-medium" />
        ))}
        {showDiff && <Diff values={account.totals} className="font-medium" />}
      </tr>
      {account.lines.map((line) => (
        <tr
          key={line.key}
          className={cn("text-muted hover:bg-hover", differs(line.values) && "bg-warning/5")}
        >
          <td className="h-10 px-4 py-2 pl-14 text-xs">{line.description || "-"}</td>
          {line.values.map((v, i) => (
            <Cell key={i} value={v} className="text-xs" />
          ))}
          {showDiff && <Diff values={line.values} className="text-xs" />}
        </tr>
      ))}
    </>
  );
}
