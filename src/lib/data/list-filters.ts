// What the utlägg and levfaktura lists' filters and search ask of the database, as Prisma where clauses. Plain functions
// over the list's query, with no database call, so they are tested on their own (list-filters.test.ts). The text search
// on columns is idsMatching's (lib/server/search.ts); this is what it cannot read: a voucher number and an amount.
import type { Prisma } from "@/lib/generated/prisma/client";
import { sekToOre } from "@/lib/domain/money";
import { LIST_FILTER } from "@/lib/domain/list-filters";
import { amountRangeFilter, picksWith, type ListQuery } from "./list-query";

/** An amount as typed in a search, "642", "642,50", "1 250 kr", in öre. Null for anything else. */
export function searchedAmount(q: string): number | null {
  const s = q
    .trim()
    .replace(/\s*kr$/i, "")
    .trim();
  if (!/^(\d{1,3}( \d{3})+|\d+)([.,]\d{1,2})?$/.test(s)) return null;
  return sekToOre(Number(s.replace(/ /g, "").replace(",", ".")));
}

/** A Fortnox voucher number as typed, "A-486", "a486", "A 486", or only "486". Null for anything else. */
export function searchedVoucher(q: string): { series?: string; number: number } | null {
  const m = /^([a-z])?\s*-?\s*(\d{1,9})$/i.exec(q.trim());
  if (!m) return null;
  return { series: m[1]?.toUpperCase(), number: Number(m[2]) };
}

/** What an utlägg search finds besides its text columns: the voucher it was booked as, and its amount. */
export function expenseSearchExtras(q: string): Prisma.ExpenseWhereInput[] {
  const or: Prisma.ExpenseWhereInput[] = [];
  const voucher = searchedVoucher(q);
  if (voucher) {
    or.push({
      verification: {
        is: {
          fortnoxNumber: voucher.number,
          ...(voucher.series ? { fortnoxSeries: voucher.series } : {}),
        },
      },
    });
  }
  const amount = searchedAmount(q);
  if (amount !== null) or.push({ grossAmount: amount });
  return or;
}

/** What a levfaktura search finds besides its text columns: its amount. Its Fortnox number is a text column. */
export function invoiceSearchExtras(q: string): Prisma.SupplierInvoiceWhereInput[] {
  const amount = searchedAmount(q);
  return amount === null ? [] : [{ amount }];
}

/**
 * The utlägg list's filter panel: the amount range and the dropdowns, OR-ed within one and AND-ed across them. A cost
 * centre is the submitter's split or a line of the voucher, so it finds an utlägg before and after kontering. An
 * account and a project are on the voucher only.
 */
export function expenseFilterWhere(q: ListQuery): Prisma.ExpenseWhereInput[] {
  const and: Prisma.ExpenseWhereInput[] = [];
  const amount = amountRangeFilter(q);
  if (amount) and.push({ grossAmount: amount });

  const line = (where: Prisma.VerificationLineWhereInput): Prisma.ExpenseWhereInput => ({
    verification: { is: { lines: { some: where } } },
  });
  const costCenters = picksWith(q, LIST_FILTER.costCenter);
  if (costCenters.length) {
    const code = { code: { in: costCenters } };
    and.push({
      OR: [{ allocations: { some: { costCenter: code } } }, line({ costCenter: code })],
    });
  }
  const accounts = picksWith(q, LIST_FILTER.account);
  if (accounts.length) and.push(line({ account: { in: accounts } }));
  const projects = picksWith(q, LIST_FILTER.project);
  if (projects.length) and.push(line({ project: { in: projects } }));
  return and;
}

/**
 * The levfaktura list's filter panel, as the utlägg list's. A levfaktura carries its kontering twice: on each share of
 * the split (cost centre, account and project) and on the voucher lines it was booked as. Either one counts.
 */
export function invoiceFilterWhere(q: ListQuery): Prisma.SupplierInvoiceWhereInput[] {
  const and: Prisma.SupplierInvoiceWhereInput[] = [];
  const amount = amountRangeFilter(q);
  if (amount) and.push({ amount });

  const costCenters = picksWith(q, LIST_FILTER.costCenter);
  if (costCenters.length) {
    and.push({
      OR: [
        { allocations: { some: { costCenter: { code: { in: costCenters } } } } },
        { lines: { some: { costCenterCode: { in: costCenters } } } },
      ],
    });
  }
  const accounts = picksWith(q, LIST_FILTER.account);
  if (accounts.length) {
    and.push({
      OR: [
        { allocations: { some: { account: { in: accounts } } } },
        { lines: { some: { account: { in: accounts } } } },
      ],
    });
  }
  const projects = picksWith(q, LIST_FILTER.project);
  if (projects.length) {
    and.push({
      OR: [
        { allocations: { some: { project: { in: projects } } } },
        { lines: { some: { project: { in: projects } } } },
      ],
    });
  }
  return and;
}
