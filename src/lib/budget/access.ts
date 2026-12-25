// Gate for every budget write: a locked budget rejects writes to its numbers. Comments stay open on a locked budget.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { canChangeLockedBudget, isAdmin } from "@/lib/domain/permissions";
import { fail, gate, type Gate } from "@/lib/api/guard";
import { announceBudgetChange } from "@/lib/server/budget-live";

type BudgetTarget =
  | { budget: string }
  | { costCenter: string } // BudgetCostCenter id (a sheet), not CostCenter
  | { account: string }
  | { lineItem: string }
  | { variable: string }
  | { change: string };

const budgetLock = { select: { id: true, lockedAt: true } } as const;

// Lock state of the budget `target` belongs to, or null if it no longer exists.
async function findLock(
  target: BudgetTarget,
): Promise<{ id: string; lockedAt: Date | null } | null> {
  if ("budget" in target) {
    return prisma.budget.findUnique({ where: { id: target.budget }, ...budgetLock });
  }
  if ("costCenter" in target) {
    const row = await prisma.budgetCostCenter.findUnique({
      where: { id: target.costCenter },
      select: { budget: budgetLock },
    });
    return row?.budget ?? null;
  }
  if ("variable" in target) {
    const row = await prisma.budgetVariable.findUnique({
      where: { id: target.variable },
      select: { budget: budgetLock },
    });
    return row?.budget ?? null;
  }
  if ("change" in target) {
    const row = await prisma.budgetChange.findUnique({
      where: { id: target.change },
      select: { budget: budgetLock },
    });
    return row?.budget ?? null;
  }
  if ("account" in target) {
    const row = await prisma.budgetAccount.findUnique({
      where: { id: target.account },
      select: { budgetCostCenter: { select: { budget: budgetLock } } },
    });
    return row?.budgetCostCenter.budget ?? null;
  }
  const row = await prisma.budgetLineItem.findUnique({
    where: { id: target.lineItem },
    select: { account: { select: { budgetCostCenter: { select: { budget: budgetLock } } } } },
  });
  return row?.account.budgetCostCenter.budget ?? null;
}

/**
 * Whether this request may write to the budget `target` belongs to.
 * Returns `{ ok }` like `gate()`, so forgetting to unwrap the verdict is a type error, not an open door.
 */
export async function allowBudgetWrite(target: BudgetTarget): Promise<Gate> {
  const g = await gate(isAdmin);
  if (!g.ok) return g;

  const lock = await findLock(target);
  if (!lock) return { ok: false, res: fail(404, "notFound") };
  if (lock.lockedAt) return { ok: false, res: fail(409, "budget.locked") };
  // Every write that passes is announced to whoever has the budget open (lib/server/budget-live.ts).
  announceBudgetChange(lock.id);
  return g;
}

/** Refuses to delete an account or sheet the editorial history names (revoked changes count), since its adjustment rows would cascade. */
export async function denyDeletingAdjusted(
  target: { account: string } | { costCenter: string },
): Promise<NextResponse | null> {
  const where =
    "account" in target
      ? { accountId: target.account }
      : { account: { budgetCostCenterId: target.costCenter } };

  const found = await prisma.budgetAdjustment.findFirst({ where, select: { id: true } });
  if (!found) return null;

  return fail(409, "account" in target ? "budget.accountInHistory" : "budget.sheetInHistory");
}

// The editorial-change door: opens only when the budget is locked, since only a locked one has something to depart from.
export async function gateEditorialChange(
  target: { budget: string } | { change: string },
): Promise<Gate> {
  const g = await gate(canChangeLockedBudget, "auth.treasurerEditorialChanges");
  if (!g.ok) return g;

  const lock = await findLock(target);
  if (!lock) return { ok: false, res: fail(404, "budget.notFound") };
  if (!lock.lockedAt) return { ok: false, res: fail(409, "budget.notLocked") };
  announceBudgetChange(lock.id);
  return g;
}
