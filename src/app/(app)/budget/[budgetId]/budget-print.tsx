"use client";

// The whole budget on paper (`hidden print:block`), whichever sheet is open on screen: the rambudget first, then
// every cost centre's detaljbudget on a page of its own, then the variables if the budget has any. Read from the
// comparison join (lib/budget/compare.ts), as the screen is, so a picked comparison prints its two columns and the
// accounts only the other side has sit among this side's by number. PDF goes through the browser's print dialog, as
// in Utfall (ledger/report-print.tsx).
//
// Colours are the app's tokens, which the print palette in globals.css sets for paper. The tinted bands need
// `print-color-adjust: exact`, or the browser drops every background to save ink.
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/ui/utils";
import { useFormat } from "@/lib/ui/use-format";
import type { AccountKind } from "@/lib/budget";
import {
  budgetLabel,
  codeOfKey,
  sheetTotals,
  ZERO_TOTALS,
  type JoinedAccount,
  type JoinedSheet,
  type Totals,
} from "@/lib/budget/compare";
import { nameUnderUnit } from "@/lib/domain/cost-center-short-name";
import {
  compareDiff,
  compareSheets,
  diffClass,
  fmt,
  fmtScalar,
  fmtSigned,
  groupByResultUnit,
  resultUnitLabel,
  resultUnitOfSheet,
} from "./budget-helpers";
import type { Budget } from "./budget-types";
import type { Comparison } from "./use-comparison";

// Cell padding and the figure columns, shared by every table so they line up page to page.
const CELL = "px-2 py-[3px]";
const FIGURE = "text-right tabular-nums whitespace-nowrap";
const NUM = cn(CELL, FIGURE);
/** The cells of a total row, which stands a little taller. */
const TOTAL_CELL = "px-2 py-1.5";
const HEAD = "px-2 pb-1.5 text-[7pt] font-semibold tracking-wide text-muted uppercase";
const FIG_COL = "w-26";

function stamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const add = (a: Totals, b: Totals): Totals => ({
  income: a.income + b.income,
  cost: a.cost + b.cost,
  result: a.result + b.result,
});

interface Ctx {
  showCompare: boolean;
  vsActuals: boolean;
  otherLabel: string | null;
}

/** The other side's figure and the difference, coloured so green is favourable (diffClass). */
function CompareCells({
  ctx,
  own,
  other,
  incomeLike,
  signed = false,
}: {
  ctx: Ctx;
  own: number | undefined;
  other: number | undefined;
  incomeLike: boolean;
  signed?: boolean;
}) {
  if (!ctx.showCompare) return null;
  const blank = own === undefined && other === undefined;
  const diff = compareDiff(own ?? 0, other ?? 0, ctx.vsActuals);
  return (
    <>
      <td className={cn(NUM, "border-l border-divider")}>
        {signed ? fmtSigned(other) : fmt(other)}
      </td>
      <td className={cn(NUM, !blank && diffClass(diff, incomeLike))}>
        {blank ? "" : fmtSigned(diff)}
      </td>
    </>
  );
}

function CompareCols({ ctx }: { ctx: Ctx }) {
  if (!ctx.showCompare) return null;
  return (
    <>
      <col className={FIG_COL} />
      <col className={FIG_COL} />
    </>
  );
}

function CompareHeads({ ctx, diff }: { ctx: Ctx; diff: string }) {
  if (!ctx.showCompare) return null;
  return (
    <>
      <th className={cn(HEAD, "border-l border-divider text-right")}>{ctx.otherLabel}</th>
      <th className={cn(HEAD, "text-right")}>{diff}</th>
    </>
  );
}

/** The line at the top of every page after the first: which budget, and which part of it. */
function RunningHead({ budget, part }: { budget: string; part: string }) {
  return (
    <div className="mb-6 flex items-baseline justify-between border-b border-divider pb-1.5 text-[7.5pt] text-muted">
      <span>{budget}</span>
      <span>{part}</span>
    </div>
  );
}

export function BudgetPrint({ budget, comparison }: { budget: Budget; comparison: Comparison }) {
  const t = useTranslations("budget.print");
  const tSheet = useTranslations("budget.sheet");
  const tRam = useTranslations("budget.rambudget");
  const tCmp = useTranslations("budget.compareGroups");
  const tGroup = useTranslations("budget.group");
  const tVars = useTranslations("budget.variables");
  const { date } = useFormat();

  // The time on the page is when it was printed, not when the page loaded.
  const [printedAt, setPrintedAt] = useState(() => new Date());
  useEffect(() => {
    const onPrint = () => setPrintedAt(new Date());
    window.addEventListener("beforeprint", onPrint);
    return () => window.removeEventListener("beforeprint", onPrint);
  }, []);

  const ctx: Ctx = {
    showCompare: comparison.otherLabel !== null,
    vsActuals: comparison.vsActuals,
    otherLabel: comparison.otherLabel,
  };
  const label = budgetLabel(budget);

  const sheets = [...comparison.joined.sheets].sort((a, b) =>
    compareSheets(
      { code: codeOfKey(a.key), name: a.name },
      { code: codeOfKey(b.key), name: b.name },
    ),
  );
  const rows = sheets.map((sheet) => ({
    sheet,
    own: sheetTotals(sheet, 0),
    other: ctx.showCompare ? sheetTotals(sheet, 1) : ZERO_TOTALS,
  }));
  const groups = groupByResultUnit(rows, (r) => resultUnitOfSheet(r.sheet));
  const sum = (items: typeof rows) =>
    items.reduce((a, r) => ({ own: add(a.own, r.own), other: add(a.other, r.other) }), {
      own: ZERO_TOTALS,
      other: ZERO_TOTALS,
    });
  const total = sum(rows);

  const totalsCells = (p: { own: Totals; other: Totals }) => (
    <>
      <td className={NUM}>{fmt(p.own.income)}</td>
      <td className={NUM}>{fmt(p.own.cost)}</td>
      <td className={NUM}>{fmtSigned(p.own.result)}</td>
      <CompareCells ctx={ctx} own={p.own.result} other={p.other.result} incomeLike signed />
    </>
  );

  const status = [
    budget.adoptedAt ? t("adopted", { date: date(budget.adoptedAt) }) : t("draft"),
    ...(budget.lockedAt ? [t("locked")] : []),
  ].join(", ");

  const facts: [string, string][] = [
    [t("status"), status],
    ...(ctx.showCompare ? ([[t("comparison"), ctx.otherLabel ?? ""]] as [string, string][]) : []),
    [t("costCenters"), String(sheets.filter((s) => s.present[0]).length)],
    [t("printed"), stamp(printedAt)],
  ];

  const own = sheets.filter((s) => s.present[0]);
  const vars = comparison.joined.vars.filter((v) => v.values[0] !== undefined || ctx.showCompare);

  return (
    <div className="hidden text-[8.5pt] leading-snug text-foreground [print-color-adjust:exact] print:block">
      {/* The first page: what this is, then the rambudget. */}
      <header className="mb-8">
        <p className="text-[7.5pt] font-semibold tracking-wide text-muted uppercase">
          {t("budget")}
        </p>
        <h1 className="mt-0.5 text-[20pt] leading-tight font-semibold">{label}</h1>
        <dl className="mt-4 flex gap-8 border-t border-divider pt-3">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-[7pt] tracking-wide text-muted uppercase">{k}</dt>
              <dd className="mt-0.5 font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </header>

      <Summary
        ctx={ctx}
        own={total.own}
        other={total.other}
        labels={{ income: tRam("income"), costs: tRam("costs"), result: tRam("result") }}
      />

      <h2 className="mt-7 mb-2 text-[12pt] font-semibold">{tSheet("frameBudget")}</h2>
      <table className="w-full table-fixed border-collapse">
        <colgroup>
          <col />
          <col className={FIG_COL} />
          <col className={FIG_COL} />
          <col className={FIG_COL} />
          <CompareCols ctx={ctx} />
        </colgroup>
        <thead className="table-header-group">
          <tr className="border-b border-border">
            <th className={cn(HEAD, "text-left")}>{t("costCenter")}</th>
            <th className={cn(HEAD, "text-right")}>{tRam("income")}</th>
            <th className={cn(HEAD, "text-right")}>{tRam("costs")}</th>
            <th className={cn(HEAD, "text-right")}>{tRam("result")}</th>
            <CompareHeads ctx={ctx} diff={tCmp("diff")} />
          </tr>
        </thead>
        {groups.map((g) => {
          const unit = resultUnitLabel(g.resultUnit, tGroup);
          return (
            <tbody key={g.resultUnit} className="break-inside-avoid">
              <tr className="bg-surface">
                <td
                  colSpan={4 + (ctx.showCompare ? 2 : 0)}
                  className={cn(CELL, "pt-1.5 font-semibold")}
                >
                  {unit}
                </td>
              </tr>
              {g.items.map((r) => {
                const code = codeOfKey(r.sheet.key);
                return (
                  <tr
                    key={r.sheet.key}
                    className={cn("border-b border-divider", !r.sheet.present[0] && "text-muted")}
                  >
                    <td className={cn(CELL, "truncate")}>
                      {code && (
                        <span className="mr-2 inline-block w-12 text-muted tabular-nums">
                          {code}
                        </span>
                      )}
                      {code ? nameUnderUnit(r.sheet) : r.sheet.name}
                      {!r.sheet.present[0] && (
                        <span className="ml-1.5 text-[7.5pt]">- {tRam("notInThisBudget")}</span>
                      )}
                    </td>
                    {totalsCells(r)}
                  </tr>
                );
              })}
              <tr className="font-semibold">
                <td className={cn(CELL, "pb-2")}>
                  {tRam("groupTotal", { resultUnit: unit.toLowerCase() })}
                </td>
                {totalsCells(sum(g.items))}
              </tr>
            </tbody>
          );
        })}
        <tbody>
          <tr className="border-t-[1.5px] border-foreground bg-surface text-[9.5pt] font-semibold">
            <td className={TOTAL_CELL}>{tRam("total")}</td>
            {totalsCells(total)}
          </tr>
        </tbody>
      </table>

      {own.map((sheet) => (
        <SheetPage
          key={sheet.key}
          ctx={ctx}
          sheet={sheet}
          budgetLabel={label}
          resultUnit={resultUnitLabel(resultUnitOfSheet(sheet), tGroup)}
          labels={{
            part: tSheet("detailBudget"),
            account: t("account"),
            description: t("description"),
            amount: t("amount"),
            income: tRam("income"),
            costs: tRam("costs"),
            totalIncome: t("totalIncome"),
            totalCosts: t("totalCosts"),
            result: tRam("result"),
            noIncome: t("noIncome"),
            noCosts: t("noCosts"),
            notInThisBudget: tRam("notInThisBudget"),
            diff: tCmp("diff"),
          }}
        />
      ))}

      {vars.length > 0 && (
        <section className="break-before-page">
          <RunningHead budget={label} part={t("variables")} />
          <h2 className="mb-3 text-[16pt] leading-tight font-semibold">{t("variables")}</h2>
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col />
              <col className={FIG_COL} />
              {ctx.showCompare && <col className={FIG_COL} />}
            </colgroup>
            <thead className="table-header-group">
              <tr className="border-b border-border">
                <th className={cn(HEAD, "text-left")}>{tVars("name")}</th>
                <th className={cn(HEAD, "text-right")}>{tVars("value")}</th>
                {ctx.showCompare && (
                  <th className={cn(HEAD, "border-l border-divider text-right")}>
                    {ctx.otherLabel}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {vars.map((v) => (
                <tr key={v.name} className="border-b border-divider">
                  <td className={cn(CELL, "font-mono text-[8pt]")}>{v.name}</td>
                  <td className={NUM}>{fmtScalar(v.values[0])}</td>
                  {ctx.showCompare && (
                    <td className={cn(NUM, "border-l border-divider")}>{fmtScalar(v.values[1])}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

/** Three figures side by side: income, costs, result, each with the other side's under it when compared. */
function Summary({
  ctx,
  own,
  other,
  labels,
}: {
  ctx: Ctx;
  own: Totals;
  other: Totals;
  labels: { income: string; costs: string; result: string };
}) {
  const items = [
    { label: labels.income, own: own.income, other: other.income, signed: false },
    { label: labels.costs, own: own.cost, other: other.cost, signed: false },
    { label: labels.result, own: own.result, other: other.result, signed: true },
  ];
  return (
    <div className="grid grid-cols-3 gap-2 break-inside-avoid">
      {items.map((it) => (
        <div key={it.label} className="rounded-control bg-surface px-3 py-2">
          <p className="text-[7pt] tracking-wide text-muted uppercase">{it.label}</p>
          <p className="mt-0.5 text-[13pt] font-semibold tabular-nums">
            {it.signed ? fmtSigned(it.own) : fmt(it.own)}
          </p>
          {ctx.showCompare && (
            <p className="text-[7.5pt] text-muted tabular-nums">
              {ctx.otherLabel}: {it.signed ? fmtSigned(it.other) : fmt(it.other)}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

type SheetLabels = Record<
  | "part"
  | "account"
  | "description"
  | "amount"
  | "income"
  | "costs"
  | "totalIncome"
  | "totalCosts"
  | "result"
  | "noIncome"
  | "noCosts"
  | "notInThisBudget"
  | "diff",
  string
>;

/** One cost centre on a page of its own: its three figures, then each account with its rows, then the result. */
function SheetPage({
  ctx,
  sheet,
  budgetLabel,
  resultUnit,
  labels,
}: {
  ctx: Ctx;
  sheet: JoinedSheet;
  budgetLabel: string;
  resultUnit: string;
  labels: SheetLabels;
}) {
  const own = sheetTotals(sheet, 0);
  const other = ctx.showCompare ? sheetTotals(sheet, 1) : ZERO_TOTALS;
  const width = 3 + (ctx.showCompare ? 2 : 0);
  const code = codeOfKey(sheet.key);

  const account = (a: JoinedAccount, first: boolean) => {
    const missing = a.totals[0] === undefined;
    const incomeLike = a.kind === "INCOME";
    return (
      <tbody
        key={a.code}
        className={cn(
          "break-inside-avoid",
          !first && "border-t border-divider",
          missing && "text-muted",
        )}
      >
        <tr className="font-semibold">
          <td className={cn(CELL, "pt-1.5 tabular-nums")}>{a.code}</td>
          <td className={cn(CELL, "pt-1.5")}>
            {a.name}
            {missing && (
              <span className="ml-1.5 text-[7.5pt] font-normal">- {labels.notInThisBudget}</span>
            )}
          </td>
          <td className={cn(NUM, "pt-1.5")}>{fmt(a.totals[0])}</td>
          <CompareCells ctx={ctx} own={a.totals[0]} other={a.totals[1]} incomeLike={incomeLike} />
        </tr>
        {a.lines.map((li, i) => (
          <tr key={li.key} className={cn(i === a.lines.length - 1 && "[&>td]:pb-1.5")}>
            <td />
            <td className={cn(CELL, "pl-4 text-muted")}>{li.description}</td>
            <td className={cn(NUM, li.values[0] === 0 ? "text-faint" : "text-muted")}>
              {fmt(li.values[0])}
            </td>
            {ctx.showCompare && (
              <>
                <td className={cn(NUM, "border-l border-divider text-muted")}>
                  {fmt(li.values[1])}
                </td>
                <td />
              </>
            )}
          </tr>
        ))}
      </tbody>
    );
  };

  const section = (
    kind: AccountKind,
    heading: string,
    totalLabel: string,
    empty: string,
    ownTotal: number,
    otherTotal: number,
  ) => {
    const accounts = sheet.accounts.filter((a) => a.kind === kind);
    return [
      <tbody key={`${kind}-head`} className="break-after-avoid">
        <tr>
          <td colSpan={width} className={cn(CELL, "pt-4 pb-1 text-[9.5pt] font-semibold")}>
            {heading}
          </td>
        </tr>
      </tbody>,
      ...(accounts.length === 0
        ? [
            <tbody key={`${kind}-empty`}>
              <tr>
                <td />
                <td colSpan={width - 1} className={cn(CELL, "text-faint italic")}>
                  {empty}
                </td>
              </tr>
            </tbody>,
          ]
        : accounts.map((a, i) => account(a, i === 0))),
      <tbody key={`${kind}-total`}>
        <tr className="border-t border-border bg-surface font-semibold">
          <td colSpan={2} className={CELL}>
            {totalLabel}
          </td>
          <td className={NUM}>{fmt(ownTotal)}</td>
          <CompareCells
            ctx={ctx}
            own={ownTotal}
            other={ctx.showCompare ? otherTotal : undefined}
            incomeLike={kind === "INCOME"}
          />
        </tr>
      </tbody>,
    ];
  };

  return (
    <section className="break-before-page">
      <RunningHead budget={budgetLabel} part={labels.part} />

      <header className="mb-4 break-after-avoid">
        <p className="text-[7.5pt] font-semibold tracking-wide text-muted uppercase">
          {resultUnit}
        </p>
        <h2 className="mt-0.5 text-[16pt] leading-tight font-semibold">
          {code && <span className="mr-2 text-muted tabular-nums">{code}</span>}
          {code ? nameUnderUnit(sheet) : sheet.name}
        </h2>
      </header>

      <Summary
        ctx={ctx}
        own={own}
        other={other}
        labels={{ income: labels.income, costs: labels.costs, result: labels.result }}
      />

      <table className="mt-5 w-full table-fixed border-collapse">
        <colgroup>
          <col className="w-14" />
          <col />
          <col className={FIG_COL} />
          <CompareCols ctx={ctx} />
        </colgroup>
        <thead className="table-header-group">
          <tr className="border-b border-border">
            <th className={cn(HEAD, "text-left")}>{labels.account}</th>
            <th className={cn(HEAD, "text-left")}>{labels.description}</th>
            <th className={cn(HEAD, "text-right")}>{labels.amount}</th>
            <CompareHeads ctx={ctx} diff={labels.diff} />
          </tr>
        </thead>
        {section(
          "INCOME",
          labels.income,
          labels.totalIncome,
          labels.noIncome,
          own.income,
          other.income,
        )}
        {section("COST", labels.costs, labels.totalCosts, labels.noCosts, own.cost, other.cost)}
        <tbody>
          <tr className="h-4" />
          <tr className="border-t-[1.5px] border-foreground text-[10pt] font-semibold">
            <td colSpan={2} className={TOTAL_CELL}>
              {labels.result}
            </td>
            <td className={cn(TOTAL_CELL, FIGURE)}>{fmtSigned(own.result)}</td>
            <CompareCells
              ctx={ctx}
              own={own.result}
              other={ctx.showCompare ? other.result : undefined}
              incomeLike
              signed
            />
          </tr>
        </tbody>
      </table>
    </section>
  );
}
