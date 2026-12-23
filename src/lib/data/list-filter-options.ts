import "server-only";

import { prisma } from "@/lib/server/db";
import { LIST_FILTER, type FilterOption, type ListFilterOptions } from "@/lib/domain/list-filters";

// What the utlägg and levfaktura lists' dropdowns offer: the cost centres, accounts and projects something on the list
// actually uses, so none picked can only ever find nothing. Names are the register's where it still has the code, else
// the one the voucher was written with.

const costCenterOption = (c: { code: string; name: string }): FilterOption => ({
  value: `${LIST_FILTER.costCenter}${c.code}`,
  label: `${c.code} - ${c.name}`,
});

/** Accounts and projects as options, named from the register. `fallback` names an account the register has lost. */
async function accountAndProjectOptions(
  accounts: string[],
  projects: string[],
  fallback: Map<string, string> = new Map(),
): Promise<Pick<ListFilterOptions, "accounts" | "projects">> {
  const [accountNames, projectNames] = await Promise.all([
    accounts.length
      ? prisma.account.findMany({
          where: { number: { in: accounts } },
          select: { number: true, name: true },
        })
      : [],
    projects.length
      ? prisma.project.findMany({
          where: { number: { in: projects } },
          select: { number: true, name: true },
        })
      : [],
  ]);
  const accountName = new Map(accountNames.map((a) => [a.number, a.name]));
  const projectName = new Map(projectNames.map((p) => [p.number, p.name]));
  const sorted = (xs: string[]) =>
    [...new Set(xs)].sort((a, b) => a.localeCompare(b, "sv", { numeric: true }));
  return {
    accounts: sorted(accounts).map((n) => {
      const name = accountName.get(n) ?? fallback.get(n);
      return { value: `${LIST_FILTER.account}${n}`, label: name ? `${n} - ${name}` : n };
    }),
    projects: sorted(projects).map((n) => {
      const name = projectName.get(n);
      return { value: `${LIST_FILTER.project}${n}`, label: name ? `${n} - ${name}` : n };
    }),
  };
}

/** The utlägg list's. `kontering` adds Konto and Projekt, which are the voucher's (the Alla scope). */
export async function getExpenseFilterOptions({
  kontering,
}: {
  kontering: boolean;
}): Promise<ListFilterOptions> {
  const onExpense = { verification: { expenseId: { not: null } } };
  const [costCenters, lines] = await Promise.all([
    prisma.costCenter.findMany({
      where: { OR: [{ allocations: { some: {} } }, { verificationLines: { some: onExpense } }] },
      select: { code: true, name: true },
      orderBy: { code: "asc" },
    }),
    kontering
      ? prisma.verificationLine.findMany({
          where: onExpense,
          distinct: ["account", "project"],
          select: { account: true, accountName: true, project: true },
        })
      : [],
  ]);
  return {
    costCenters: costCenters.map(costCenterOption),
    ...(await accountAndProjectOptions(
      lines.map((l) => l.account),
      lines.flatMap((l) => (l.project ? [l.project] : [])),
      new Map(lines.map((l) => [l.account, l.accountName])),
    )),
  };
}

/** The levfaktura list's, from each invoice's split and its voucher lines. `kontering` as for utlägg. */
export async function getInvoiceFilterOptions({
  kontering,
}: {
  kontering: boolean;
}): Promise<ListFilterOptions> {
  const [allocationCenters, lineCenterCodes, allocations, lines] = await Promise.all([
    prisma.costCenter.findMany({
      where: { invoiceAllocations: { some: {} } },
      select: { code: true, name: true },
    }),
    prisma.supplierInvoiceLine.findMany({
      where: { costCenterCode: { not: null } },
      distinct: ["costCenterCode"],
      select: { costCenterCode: true },
    }),
    kontering
      ? prisma.supplierInvoiceAllocation.findMany({
          distinct: ["account", "project"],
          select: { account: true, project: true },
        })
      : [],
    kontering
      ? prisma.supplierInvoiceLine.findMany({
          distinct: ["account", "project"],
          select: { account: true, project: true },
        })
      : [],
  ]);
  // A line names its cost centre by code only: its name is the register's.
  const known = new Set(allocationCenters.map((c) => c.code));
  const lineCenters = await prisma.costCenter.findMany({
    where: {
      code: {
        in: lineCenterCodes.flatMap((l) =>
          l.costCenterCode && !known.has(l.costCenterCode) ? [l.costCenterCode] : [],
        ),
      },
    },
    select: { code: true, name: true },
  });
  const both = [...allocations, ...lines];
  return {
    costCenters: [...allocationCenters, ...lineCenters]
      .sort((a, b) => a.code.localeCompare(b.code, "sv"))
      .map(costCenterOption),
    ...(await accountAndProjectOptions(
      both.flatMap((l) => (l.account ? [l.account] : [])),
      both.flatMap((l) => (l.project ? [l.project] : [])),
    )),
  };
}
