// Who may see, edit and delete one utlägg. Checks, not loaders (routes already fetch the expense). The viewing rule
// lives in lib/data/expense-scope.ts.
import { NextResponse } from "next/server";
import { expenseScopeOf, scopeIncludes } from "@/lib/data/expense-scope";
import { isAdmin } from "@/lib/domain/permissions";
import { isSigned } from "@/lib/domain/status";
import type { ExpenseStatus } from "@/lib/domain/types";
import { fail, type Actor } from "@/lib/api/guard";
import { applied } from "@/lib/api/stale-write";
import type { TxClient } from "@/lib/server/tx";

/** Whether `actor` may see this expense at all, see `ExpenseScope`. */
async function canViewExpense(
  actor: Actor,
  expense: { id: string; submitterId: string },
): Promise<boolean> {
  return scopeIncludes(await expenseScopeOf(actor), expense);
}

/** A hidden expense answers 404, not 403 (its existence is not the caller's business). Returns that response, or null when in scope. */
export async function denyExpenseView(
  actor: Actor,
  expense: { id: string; submitterId: string },
): Promise<NextResponse | null> {
  return (await canViewExpense(actor, expense)) ? null : fail(404, "expense.notFound");
}

/** Whether `actor` may change this expense's fields: the submitter or an admin (also limited by status, see `isEditable`). */
export const canEditExpense = (actor: Actor, expense: { submitterId: string }) =>
  expense.submitterId === actor.id || isAdmin(actor.capabilities);

/**
 * First in the transaction of a write that goes beside the utlägg's own row (its receipts): holds the row, and stops the
 * write when the utlägg has been sent in or attested since `expense` was read. Run inside `commit`.
 */
export async function holdAsRead(
  tx: TxClient,
  expense: { id: string; status: ExpenseStatus },
): Promise<void> {
  applied(
    await tx.expense.updateMany({
      where: { id: expense.id, status: expense.status },
      data: { updatedAt: new Date() },
    }),
  );
}

/** Whether `actor` may delete this expense and its receipts: an admin any, the submitter their own until signed. */
export function denyExpenseDelete(
  actor: Actor,
  expense: { submitterId: string; status: ExpenseStatus },
): NextResponse | null {
  if (isAdmin(actor.capabilities)) return null;
  const isOwner = expense.submitterId === actor.id;
  if (isOwner && !isSigned(expense.status)) return null;
  return fail(403, isOwner ? "expense.deleteSignedAdminOnly" : "expense.noDeleteAccess");
}
