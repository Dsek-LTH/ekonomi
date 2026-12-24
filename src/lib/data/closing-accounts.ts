import "server-only";

import { reconciliationState, type ReconciliationState } from "@/lib/closing/reconciliation";
import type { ClosingYear } from "@/lib/data/closing";
import { oreToSEK } from "@/lib/domain/money";
import { prisma } from "@/lib/server/db";

export interface BalanceAccount {
  account: string;
  name: string;
  /** SEK, positive is debit. */
  opening: number;
  closing: number;
  /** `balance` is what it stood at when marked, in SEK. Null where that was not kept. */
  reconciled: { at: string; by: string | null; note: string; balance: number | null } | null;
  state: ReconciliationState;
  accountNote: string;
}

// BAS classes 1 and 2; compared as strings (four-digit numbers).
const isBalanceAccount = (account: string) => account < "3000";

/** Class 1 and 2 accounts with a ledger balance, and whether each is marked reconciled. Accounts that opened and closed at nothing are left out. */
export async function getBalanceAccounts(year: ClosingYear): Promise<BalanceAccount[]> {
  const [balances, marks, notes] = await Promise.all([
    prisma.ledgerAccountBalance.findMany({
      where: { financialYear: year.id, costCenterCode: "" },
      orderBy: { account: "asc" },
    }),
    prisma.accountReconciliation.findMany({
      where: { financialYear: year.id },
      include: { reconciledBy: { select: { name: true } } },
    }),
    prisma.accountNote.findMany(),
  ]);
  const markOf = new Map(marks.map((m) => [m.account, m]));
  const noteOf = new Map(notes.map((n) => [n.account, n.body]));

  return balances
    .filter((b) => isBalanceAccount(b.account) && (b.opening !== 0 || b.closing !== 0))
    .map((b) => {
      const mark = markOf.get(b.account);
      const closing = oreToSEK(b.closing);
      const reconciled = mark
        ? {
            at: mark.reconciledAt.toISOString(),
            by: mark.reconciledBy?.name ?? null,
            note: mark.note,
            balance: mark.balanceOre === null ? null : oreToSEK(mark.balanceOre),
          }
        : null;
      return {
        account: b.account,
        name: b.accountName,
        opening: oreToSEK(b.opening),
        closing,
        reconciled,
        state: reconciliationState(reconciled, closing),
        accountNote: noteOf.get(b.account) ?? "",
      };
    });
}
