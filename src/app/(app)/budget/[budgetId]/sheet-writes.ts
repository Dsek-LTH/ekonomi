// What a paste, a cut, Delete and Ta bort write to the sheet. Each is one request and one ⌘Z step (use-undo.ts).
import { toStored, type BudgetGrid } from "@/lib/budget/grid";
import { normalizeFormula } from "./budget-helpers";
import type { Account, ApiFn, Budget, BudgetCC, LineItem } from "./budget-types";
import { withLine, withLineFields, withLineOrder, withoutLine, withSheet } from "./patch-budget";
import type { LineBody, UndoStep } from "./use-undo";
import { RANGE_COLS } from "./use-range-select";

type CellField = (typeof RANGE_COLS)[number];
type CellText = Partial<Record<CellField, string>>;
type Steps<K extends UndoStep["kind"]> = Extract<UndoStep, { kind: K }>;

export const liUrl = (id: string) => `/api/budget-line-items/${id}`;

const textOf = (li: LineBody): LineBody => ({
  description: li.description,
  expression: li.expression,
});
const madeLine = (accountId: string, li: LineBody & { id: string }) => ({
  accountId,
  lineId: li.id,
  body: textOf(li),
});

export function sheetWrites({
  cc,
  ccCode,
  grid,
  budgetId,
  api,
  record,
  forgetCell,
  lineById,
  accountOfLine,
  linesOf,
}: {
  cc: BudgetCC;
  ccCode: string;
  grid: BudgetGrid;
  budgetId: string;
  api: ApiFn;
  record: (step: UndoStep) => void;
  /** Drop a cell's edit buffer after writing it from outside (use-budget-cells.tsx). */
  forgetCell: (id: string, field: string) => void;
  /** Every line on the sheet, and which account each is drawn under. */
  lineById: ReadonlyMap<string, LineItem>;
  accountOfLine: ReadonlyMap<string, Account>;
  linesOf: (account: Account) => LineItem[];
}) {
  /** One ⌘Z for the whole write: the cells written back, and the lines made deleted. */
  function recordAll(
    cells: Steps<"fields">["steps"],
    made: Steps<"lines">["lines"],
    orders: Steps<"lines">["orders"],
  ) {
    const steps: UndoStep[] = [];
    if (cells.length) steps.push({ kind: "fields", steps: cells });
    if (made.length) steps.push({ kind: "lines", created: true, lines: made, orders });
    if (steps.length) record(steps.length === 1 ? steps[0] : { kind: "group", steps });
  }

  /** Values written from a cell down and to the right. The cells in `from` (a cut) are emptied. */
  async function pasteBlock(
    line: string,
    col: number,
    rows: string[][],
    from: { lines: string[]; left: number; right: number } | null,
  ) {
    // Every cell the paste changes, worked out first and then sent as one write, so the block
    // lands at once (and is one ⌘Z step) rather than cell by cell.
    const changes = new Map<string, CellText>();
    const before = new Map<string, CellText>();
    const put = (id: string, field: CellField, value: string) => {
      const li = lineById.get(id);
      if (!li) return;
      const stored =
        field === "expression" ? toStored(normalizeFormula(value), ccCode, grid) : value;
      forgetCell(id, field);
      // Written over again with what it holds already: nothing to change after all.
      if (stored === li[field]) {
        const had = changes.get(id);
        if (had) delete had[field];
        return;
      }
      changes.set(id, { ...changes.get(id), [field]: stored });
      before.set(id, { ...before.get(id), [field]: li[field] });
    };
    const account = accountOfLine.get(line);
    if (!account) return;
    const own = linesOf(account).map((l) => l.id);
    const written = new Set<string>();
    const create: { accountId: string; description: string; expression: string }[] = [];
    const start = own.indexOf(line);
    for (let r = 0; r < rows.length; r++) {
      const id = own[start + r];
      if (id) {
        for (let c = 0; c < rows[r].length; c++) {
          const field = RANGE_COLS[col + c];
          if (!field) break;
          written.add(`${id}:${field}`);
          put(id, field, rows[r][c].trim());
        }
        continue;
      }
      // Past the account's last line: a new line at its end, as typing in its blank row makes.
      const made = { description: "", expression: "" };
      for (let c = 0; c < rows[r].length; c++) {
        const field = RANGE_COLS[col + c];
        if (!field) break;
        const v = rows[r][c].trim();
        made[field] = field === "expression" ? toStored(normalizeFormula(v), ccCode, grid) : v;
      }
      if (made.description || made.expression) create.push({ accountId: account.id, ...made });
    }
    if (from)
      for (const id of from.lines)
        for (const field of RANGE_COLS.slice(from.left, from.right + 1))
          if (!written.has(`${id}:${field}`)) put(id, field, "");

    const lines = [...changes].flatMap(([id, fields]) =>
      Object.keys(fields).length ? [{ id, ...fields }] : [],
    );
    if (lines.length === 0 && create.length === 0) return;
    await api<{ created: LineItem[] }>(
      `/api/budgets/${budgetId}/cells`,
      "POST",
      { lines, create },
      (b, { created }) =>
        created.reduce(
          (acc, li) => withLine(acc, account.id, li),
          lines.reduce<Budget>((acc, { id, ...fields }) => withLineFields(acc, id, fields), b),
        ),
      // One ⌘Z for the whole paste: the cells written back and the lines made deleted.
      ({ created: made }) => {
        recordAll(
          lines.map(({ id, ...after }) => ({
            url: liUrl(id),
            before: before.get(id) ?? {},
            after,
          })),
          made.map((m) => madeLine(account.id, m)),
          [{ accountId: account.id, ids: [...own, ...made.map((m) => m.id)] }],
        );
      },
    );
  }

  /**
   * Copied rows pasted with the caret on a line: written over it and the lines below it in its
   * account, the rest added at the account's end. With the caret on the account's own row, all
   * are added at the end. One ⌘Z puts back what was written over and deletes what was made.
   */
  function pasteRows(ids: string[], accountId: string, lineId: string | null) {
    const was = new Map(
      (cc.accounts.find((a) => a.id === accountId)?.lineItems ?? []).map((l) => [l.id, l]),
    );
    return api<BudgetCC & { pasted: { overwritten: string[]; created: string[] } }>(
      `/api/budgets/${budgetId}/cost-centers/${cc.id}/paste`,
      "POST",
      { accountId, lineItemIds: ids, ...(lineId && { overwriteFrom: lineId }) },
      // Only this sheet's accounts are taken from the answer.
      (b, { accounts }) => withSheet(b, cc.id, (sheet) => ({ ...sheet, accounts })),
      ({ accounts, pasted }) => {
        const now = accounts.find((a) => a.id === accountId)?.lineItems ?? [];
        const after = new Map(now.map((l) => [l.id, l]));
        recordAll(
          pasted.overwritten.flatMap((id) => {
            const from = was.get(id);
            const to = after.get(id);
            return from && to ? [{ url: liUrl(id), before: textOf(from), after: textOf(to) }] : [];
          }),
          pasted.created.flatMap((id) => {
            const li = after.get(id);
            return li ? [madeLine(accountId, li)] : [];
          }),
          [{ accountId, ids: now.map((l) => l.id) }],
        );
      },
    );
  }

  /** Accounts copied elsewhere, added to this sheet with their lines (or only those in `lineIds`). */
  function pasteAccounts(ids: string[], lineIds: string[] | undefined) {
    return api<BudgetCC>(
      `/api/budgets/${budgetId}/cost-centers/${cc.id}/paste`,
      "POST",
      { accountIds: ids, ...(lineIds && { accountLineIds: lineIds }) },
      // Only this sheet's accounts are taken from the answer.
      (b, { accounts }) => withSheet(b, cc.id, (sheet) => ({ ...sheet, accounts })),
    );
  }

  /** The account's lines in this order. The route moves a line it is handed from another account. */
  function orderLines(accountId: string, ids: string[], onSaved?: () => void) {
    return api(
      `/api/budget-accounts/${accountId}/line-items/reorder`,
      "POST",
      { orderedIds: ids },
      (b) => withLineOrder(b, accountId, ids),
      onSaved,
    );
  }

  /** Cut rows onto the end of this account, wherever they were in the budget. */
  function moveRows(ids: string[], accountId: string, onSaved: () => void) {
    const own = (cc.accounts.find((a) => a.id === accountId)?.lineItems ?? [])
      .map((l) => l.id)
      .filter((id) => !ids.includes(id));
    return orderLines(accountId, [...own, ...ids], onSaved);
  }

  /** Delete on rows or a block of cells: emptied in one write, one ⌘Z, as a paste is sent. */
  async function clearCells(lines: string[], left: number, right: number) {
    const fields = RANGE_COLS.slice(left, right + 1);
    const writes = lines.flatMap((id) => {
      const li = lineById.get(id);
      if (!li) return [];
      const before: CellText = {};
      const after: CellText = {};
      for (const f of fields) {
        forgetCell(id, f);
        if (li[f] === "") continue;
        before[f] = li[f];
        after[f] = "";
      }
      return Object.keys(after).length ? [{ id, before, after }] : [];
    });
    if (writes.length === 0) return;
    const body = { lines: writes.map(({ id, after }) => ({ id, ...after })) };
    await api(
      `/api/budgets/${budgetId}/cells`,
      "POST",
      body,
      (b) => body.lines.reduce<Budget>((acc, { id, ...f }) => withLineFields(acc, id, f), b),
      () =>
        recordAll(
          writes.map(({ id, before, after }) => ({ url: liUrl(id), before, after })),
          [],
          [],
        ),
    );
  }

  /** Delete the lines. */
  async function removeRows(ids: string[]) {
    // No question first: one ⌘Z brings them all back, as a single row's delete does.
    // One write for them all, and one ⌘Z (use-undo.ts) that makes them all again, in one write,
    // where they stood.
    const lines = ids.flatMap((id) => {
      const account = cc.accounts.find((a) => a.lineItems.some((l) => l.id === id));
      const li = account?.lineItems.find((l) => l.id === id);
      return account && li ? [madeLine(account.id, li)] : [];
    });
    const orders = [...new Set(lines.map((l) => l.accountId))].map((accountId) => ({
      accountId,
      ids: (cc.accounts.find((a) => a.id === accountId)?.lineItems ?? []).map((l) => l.id),
    }));
    await api(
      `/api/budgets/${budgetId}/lines/delete`,
      "POST",
      { ids },
      (b) => ids.reduce((acc, id) => withoutLine(acc, id), b),
      () => record({ kind: "lines", created: false, lines, orders }),
    );
  }

  return { pasteBlock, pasteRows, pasteAccounts, orderLines, moveRows, clearCells, removeRows };
}
