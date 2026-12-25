// The per-cost-centre sheet: income and costs as two cards of account, line-item and Summa
// rows. Owns what is selected and copied, and the per-sheet drafts. Select and edit come from
// useCellEdit, the drag from useLineDrag, and what is written from sheet-writes.ts.
import { SOFT_FILL, PlainButton } from "@/components/ui/button";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { effectiveKind, isResultAccount, type AccountKind } from "@/lib/budget";
import { sheetTotals, ZERO_TOTALS } from "@/lib/budget/compare";
import { toStored, type BudgetGrid, type ColumnDef } from "@/lib/budget/grid";
import { useFormat } from "@/lib/ui/use-format";
import { usePhone } from "@/lib/ui/media";
import { cn } from "@/lib/ui/utils";
import { IconButton } from "@/components/ui/icon-button";
import { IconComment, IconTrash } from "@/components/ui/icons";
import { ContextMenu, MenuItem } from "@/components/ui/menu";
import type { CommentField } from "@/lib/budget/payload";
import { resultImpact } from "@/lib/budget/changes";

import { ccTotals, landsInside, fmt, normalizeFormula, type AdjustmentRow } from "./budget-helpers";
import { withComment, withLine, withNewAccount, withoutComment } from "./patch-budget";
import { CommentPanel, commentsAt, useCommentThreads, type CommentTarget } from "./sheet-comments";
import { useCellEdit, type RangeKeys } from "./use-cell-edit";
import {
  amountForCopy,
  headerKey,
  isHeaderKey,
  RANGE_COLS,
  runsOf,
  useRangeSelect,
} from "./use-range-select";
import { lineStep, type UndoStep } from "./use-undo";
import { useLineDrag } from "./use-line-drag";
import { liUrl, sheetWrites } from "./sheet-writes";
import { SheetHead, SummaryStrip } from "./sheet-summary";
import { SheetSelectionBar } from "./sheet-selection-bar";
import { useSheetClipboard } from "./use-sheet-clipboard";
import { SheetProvider, type SheetCompare, type SheetValue } from "./sheet-context";
import { SheetGrid } from "./sheet-section";
import { useNotify } from "@/components/shell/notifications";
import type { AccountRecord } from "@/lib/domain/types";
import type {
  Account,
  BudgetCC,
  BudgetClip,
  Comment,
  Evaluated,
  LineItem,
  Draft,
  CellFn,
  FormulaFn,
  ApiFn,
} from "./budget-types";

/** The line and column of the cell `el` is in, or null when it is in none. */
function lineCellOf(el: Element | null): { line: string; col: number } | null {
  const line = el?.closest<HTMLElement>("tr[data-line]")?.dataset.line;
  const col = Number(el?.closest<HTMLElement>("td[data-range-col]")?.dataset.rangeCol);
  return line && Number.isFinite(col) ? { line, col } : null;
}

export function CostCenterSheet(props: {
  cc: BudgetCC;
  ccCode: string;
  ev: Evaluated;
  grid: BudgetGrid;
  columns: ColumnDef[];
  compare: SheetCompare | null;
  isAdmin: boolean;
  canComment: boolean;
  userId: string;
  renderCell: CellFn;
  renderFormula: FormulaFn;
  /** The formula bar (use-budget-cells.tsx), drawn above the sheet. */
  formulaBar: ReactNode;
  /** Drop a cell's edit buffer after writing it from outside (use-budget-cells.tsx). */
  forgetCell: (id: string, field: string) => void;
  api: ApiFn;
  budgetId: string;
  accounts: AccountRecord[];
  adjustments: Map<string, AdjustmentRow[]>;
  clip: BudgetClip | null;
  onCopy: (clip: BudgetClip | null) => void;
  /** Puts a line made or deleted on the page's ⌘Z history (use-undo.ts). */
  record: (step: UndoStep) => void;
}) {
  const {
    cc,
    ccCode,
    ev,
    grid,
    columns,
    compare,
    isAdmin,
    canComment,
    userId,
    renderCell,
    renderFormula,
    formulaBar,
    forgetCell,
    api,
    budgetId,
    accounts,
    adjustments,
    clip,
    onCopy,
    record,
  } = props;
  const t = useTranslations("budget.sheet");
  const tCol = useTranslations("budget.col");
  const tRam = useTranslations("budget.rambudget");
  const tChanges = useTranslations("budget.changes");
  const tAlloc = useTranslations("allocation");
  const tGroup = useTranslations("budget.compareGroups");
  const tBook = useTranslations("book");
  const { date } = useFormat();

  // The block of cells (use-range-select.ts) is made further down, once the rows are known;
  // the cell keys reach it through this ref.
  const rangeKeys = useRef<RangeKeys | null>(null);
  // Accounts picked by their own numbers (a click, Shift+click, or a drag over them): each with
  // its header row and lines, for copying whole accounts. Apart from the block of cells: picking
  // one lets go of the other.
  const [accountPick, setAccountPick] = useState<{ from: string; to: string } | null>(null);
  // Cells last copied (⌘C) or cut (⌘X): where they are, framed until let go, and the text they
  // put on the system clipboard, so a paste can tell it is those values coming back. A cut is
  // also faded, and its cells are emptied once pasted.
  const [heldCells, setHeldCells] = useState<{
    lines: string[];
    left: number;
    right: number;
    text: string;
    cut: boolean;
  } | null>(null);
  const cellEdit = useCellEdit("space-y-4", rangeKeys);
  const notify = useNotify();

  // Sheet-local UI state: the open comment thread, half-written comments (by target, so one
  // survives closing its thread), the right-click menu, and drafts for the new-row inputs.
  const comments = useCommentThreads();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const commentDraft = {
    get: (key: string) => drafts[key] ?? "",
    set: (key: string, v: string) => setDrafts((m) => ({ ...m, [key]: v })),
  };
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    anchor: HTMLElement;
    target: CommentTarget;
    label: string;
  } | null>(null);
  const [newRow, setNewRow] = useState<Record<string, Draft>>({});

  const badLine = new Set(ev.badLineItems);
  const badAccount = new Set(ev.badAccounts);
  // Left margin: the row number, which is the row's handle as in a spreadsheet. A click
  // selects the row (Shift: the rows to it), a press and drag moves it (`pressRowNumber`).
  // `table-fixed` sizes from the colgroup, so a 0px column with padded cells overflows into its
  // neighbour; on a phone the cell is emptied instead.
  const gut = (
    n: number | undefined,
    handle?: {
      label: string;
      selected: boolean;
      onPointerDown: (e: React.PointerEvent) => void;
      /** An account's own number (picks the account), not a line's. */
      account?: boolean;
    },
  ) => {
    if (narrow) return <td className="p-0" />;
    return (
      <td
        className={cn(
          "relative select-none border-r border-border p-0 align-middle",
          handle?.selected && SOFT_FILL,
        )}
      >
        {handle ? (
          <PlainButton
            data-row-number
            data-account-number={handle.account || undefined}
            tabIndex={-1}
            aria-label={handle.label}
            title={handle.label}
            onPointerDown={handle.onPointerDown}
            className={cn(
              "flex h-7 w-full items-center justify-center text-[11px] tabular-nums",
              handle.selected ? "font-medium text-foreground" : "text-faint hover:text-muted",
            )}
          >
            {n ?? ""}
          </PlainButton>
        ) : (
          <span className="flex h-7 items-center justify-center text-[11px] tabular-nums text-faint">
            {n ?? ""}
          </span>
        )}
      </td>
    );
  };

  // Row delete, revealed on hover or keyboard focus.
  const del = (onClick: () => void, label: string) => (
    <IconButton size="sm" tone="danger" reveal onClick={onClick} label={label}>
      <IconTrash className="size-4" />
    </IconButton>
  );

  const income = cc.accounts.filter((a) => effectiveKind(a.accountCode) === "INCOME");
  const cost = cc.accounts.filter((a) => effectiveKind(a.accountCode) === "COST");
  const totals = ccTotals(cc, ev);

  // How much of the result is editorial changes (already in the totals above).
  const changeImpact = cc.accounts.reduce((sum, a) => {
    const net = (adjustments.get(a.id) ?? []).reduce((s, r) => s + r.amount, 0);
    return sum + resultImpact(effectiveKind(a.accountCode), net);
  }, 0);

  // The comparison (utfall or another budget, see use-comparison.tsx) adds two non-grid
  // columns after Belopp. What only the other side has (`ghostAccounts`, rows missing here)
  // renders read-only and unbudgeted, since the blank is the finding.
  // Below md there is 361px of screen for 506px of fixed columns: chrome and the comparison give.
  const narrow = usePhone();
  const [compareOnPhone, setCompareOnPhone] = useState(false);
  const showCompare = compare !== null && (!narrow || compareOnPhone);
  const compareTotals = compare ? sheetTotals(compare.sheet, 1) : ZERO_TOTALS;
  const compareAccounts = new Map((compare?.sheet.accounts ?? []).map((a) => [a.code, a]));
  const ownCodes = new Set(cc.accounts.map((a) => a.accountCode));
  // Only while the comparison columns show: a ghost row's content is all in them.
  const ghostAccounts = showCompare
    ? compare.sheet.accounts.filter((a) => !ownCodes.has(a.code))
    : [];

  // Fixed widths; Beskrivning is elastic. On a phone (361px) the desktop set leaves
  // Beskrivning nothing, so chrome shrinks: gutter 36 to 0 (drag is not usable on touch),
  // konto 110 to 56 (a four-digit number and its padding, and the header's "Konto"), belopp
  // 260 to 84 (a six-figure amount with its sign; the equation is shown on tap, see `compact`
  // in use-budget-cells.tsx).
  // The margin holds the row number. The actions hold only the delete
  // (a 24px icon button and its cell's padding), the same at every width.
  const GUT_W = narrow ? 0 : 36,
    ACT_W = 32;
  const staticWidth = (c: ColumnDef): number | undefined =>
    c.key === "beskrivning"
      ? undefined
      : c.key === "konto"
        ? narrow
          ? 56
          : 110
        : narrow
          ? 84
          : 260;

  const draft = (id: string): Draft => newRow[id] ?? { description: "", expression: "" };
  const setDraft = (id: string, patch: Partial<Draft>) =>
    setNewRow((m) => ({ ...m, [id]: { ...draft(id), ...patch } }));

  // Accounts whose blank row is being saved. Enter and then leaving the row both ask, from the
  // same render's draft, and would otherwise make the line twice.
  const creating = useRef(new Set<string>());

  async function createLine(accountId: string) {
    const d = newRow[accountId];
    if (!d || (!d.description.trim() && !d.expression.trim())) return;
    if (creating.current.has(accountId)) return;
    creating.current.add(accountId);
    // Bound like an edit of an existing cell (commitFormula in use-budget-cells.tsx), or a typed
    // "=#3" is stored as written and never resolves.
    const expression = toStored(normalizeFormula(d.expression), ccCode, grid) || "0";
    const body = { description: d.description.trim(), expression };
    // Emptied at once, so the blank row is ready for the next line while this one saves.
    setNewRow((m) => {
      const n = { ...m };
      delete n[accountId];
      return n;
    });
    try {
      // The route returns the row it made, so no re-read of the budget is needed.
      const order = cc.accounts.find((a) => a.id === accountId)?.lineItems.map((l) => l.id) ?? [];
      const ok = await api<LineItem>(
        `/api/budget-accounts/${accountId}/line-items`,
        "POST",
        body,
        (b, line) => withLine(b, accountId, line),
        ({ id: lineId }) => {
          record(lineStep(true, { accountId, lineId, body }, [...order, lineId]));
        },
      );
      // Refused: the text comes back, unless something new has been written there since.
      if (!ok) setNewRow((m) => (m[accountId] ? m : { ...m, [accountId]: d }));
    } finally {
      creating.current.delete(accountId);
    }
  }

  // Accounts come from the synced chart; those already on the sheet are filtered out except
  // `keep` (the row's own). Balance accounts (1xxx, 2xxx) are never offered, and a section
  // only offers its own side (3xxx under Intäkter, 4xxx-8xxx under Kostnader). The server
  // refuses the rest too (lib/budget/account-validation.ts).
  const used = new Set(cc.accounts.map((a) => a.accountCode));
  const accountOptionsFor = (kind: AccountKind, keep?: string) =>
    accounts
      .filter((a) =>
        a.number === keep
          ? true
          : a.active &&
            !used.has(a.number) &&
            isResultAccount(a.number) &&
            effectiveKind(a.number) === kind,
      )
      .map((a) => ({ value: a.number, label: `${a.number} - ${a.name}`, short: a.number }));

  async function createAccount(kind: AccountKind, code: string) {
    if (!code.trim()) return;
    // The server resolves the name from the chart, so the new account comes from the response.
    await api<Account>(
      `/api/budgets/${budgetId}/cost-centers/${cc.id}/accounts`,
      "POST",
      // The section, so the server can refuse a code that does not belong on it.
      { accountCode: code.trim(), kind },
      (b, account) => withNewAccount(b, cc.id, account),
    );
  }

  const sheetRef = useRef<HTMLDivElement>(null);
  const lineDrag = useLineDrag({
    cc,
    sheetRef,
    save: (accountId, ids) => writes.orderLines(accountId, ids),
    // A copy is of rows where they stood: moving one of them ends it (and its frame), so a
    // copy never comes to span two accounts. The same for cells on the row moved.
    onMoved: letGoOfCopy,
  });
  const { lineById, linesOf } = lineDrag;

  // Drawn order: Intäkter, then Kostnader, each account's rows as they stand (mid-drag too).
  // Each account's own row comes first, then its lines: the block can take the account's row
  // (its name and total) as well as its lines'.
  const lineOrder = [...income, ...cost].flatMap((a) => [
    headerKey(a.id),
    ...linesOf(a).map((l) => l.id),
  ]);
  // Which account each line (and account row) is drawn under: a block, and a paste, stay inside one.
  const accountOfLine = new Map(
    cc.accounts.flatMap((a) => [
      [headerKey(a.id), a] as const,
      ...linesOf(a).map((l) => [l.id, a] as const),
    ]),
  );
  const writes = sheetWrites({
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
  });
  const range = useRangeSelect({
    order: lineOrder,
    accountOf: (id) => accountOfLine.get(id)?.id,
    sheetRef,
    isEditing: () => cellEdit.editing,
  });

  /**
   * A block that spans the whole row (Beskrivning and Belopp) over two rows or more is those
   * rows, as selecting whole rows is in a spreadsheet. Anything narrower is cells: their values,
   * never the rows they sit on. The bar says which (rader or celler), so a copy is never a guess.
   */
  // Whole rows selected (by their numbers, ⌘-clicked, or a block across the row).
  const blockIsRows = range.rows.length > 0;
  /**
   * A block across the row that takes an account's own row: that account, with the lines in the
   * block (some, all or none), copied and pasted together.
   */
  const blockAccount = (() => {
    if (!blockIsRows) return null;
    const header = range.rows.find(isHeaderKey);
    const account = header ? accountOfLine.get(header) : undefined;
    return account ? { account, lines: range.rows.filter((id) => !isHeaderKey(id)) } : null;
  })();

  /**
   * ⌘C on a block: tab-separated, a line per row, what the cells show (Belopp as kronor), for
   * a spreadsheet elsewhere. A block of whole rows is also put on the page's clipboard as those
   * rows, as Kopiera rader would, so ⌘V in an account here pastes them as rows.
   */
  function copyRange(): boolean {
    if (chosenAccounts.length > 0) {
      copyAccounts();
      return true;
    }
    // Whole rows: their two columns, even when picked apart with ⌘-click. Else the block's.
    const rect = blockIsRows ? { left: 0, right: RANGE_COLS.length - 1 } : range.rect;
    if (!rect || (!blockIsRows && !range.multi)) return false;
    const lines = blockIsRows ? range.rows : range.lines;
    const text = blockText(lines, rect.left, rect.right);
    void navigator.clipboard.writeText(text).catch(() => {});
    // The whole account (its row and all its lines): copied as the account, as its number does.
    if (blockAccount) {
      onCopy({
        kind: "accounts",
        ids: [blockAccount.account.id],
        lineIds: blockAccount.lines,
      });
      setHeldCells(null);
      range.clear();
    } else if (blockIsRows) copyRows(rowsChosen(), false);
    else holdCells(lines, rect.left, rect.right, text, false);
    return true;
  }

  /**
   * ⌘C on the one selected cell: its value in the same form as a block's (Belopp as kronor, not
   * what the cell shows, which for a formula is its working too), framed like a block.
   */
  function copyCell(input: HTMLInputElement): boolean {
    const cell = lineCellOf(input);
    if (!cell) return false;
    const { line, col } = cell;
    const text = blockText([line], col, col);
    void navigator.clipboard.writeText(text).catch(() => {});
    holdCells([line], col, col, text, false);
    return true;
  }

  /** A block's values as a spreadsheet takes them: a line per row, tabs between columns. */
  function blockText(lines: string[], left: number, right: number): string {
    const cols = RANGE_COLS.slice(left, right + 1);
    return lines
      .map((id) => {
        // An account's own row: its name and its total.
        const account = isHeaderKey(id) ? accountOfLine.get(id) : undefined;
        return cols
          .map((c) =>
            account
              ? c === "description"
                ? account.accountName
                : amountForCopy(ev.accounts[`${ccCode}:${account.accountCode}`])
              : c === "description"
                ? (lineById.get(id)?.description ?? "")
                : amountForCopy(ev.lineItems[id]),
          )
          .join("\t");
      })
      .join("\n");
  }

  /**
   * ⌘X on cells (a block, or the one selected cell): their values go on the system clipboard
   * and the cells are marked, faded and framed. The next ⌘V of those values moves them: written
   * from the selected cell and emptied where they were (`pasteBlock`).
   */
  function cutCellsHere(): boolean {
    if (!isAdmin) return false;
    let lines: string[];
    let left: number;
    let right: number;
    if (range.multi && range.rect) {
      lines = range.lines;
      left = range.rect.left;
      right = range.rect.right;
    } else {
      const el = document.activeElement;
      const cell = lineCellOf(el);
      if (!cell || !sheetRef.current?.contains(el)) return false;
      lines = [cell.line];
      left = right = cell.col;
    }
    const text = blockText(lines, left, right);
    void navigator.clipboard.writeText(text).catch(() => {});
    holdCells(lines, left, right, text, true);
    return true;
  }

  /** Cells copied or cut: framed (and faded, if cut) until pasted, let go or replaced. */
  function holdCells(lines: string[], left: number, right: number, text: string, cut: boolean) {
    // Copied rows are let go of, or the next paste would bring them and not these cells.
    if (clip) onCopy(null);
    setHeldCells({ lines, left, right, text, cut });
    // Let go of the block, so the bar turns to what was taken and how to paste it.
    range.clear();
  }

  /**
   * ⌘V of several values on a selected cell: written from that cell down and to the right, within
   * its account (nothing past Belopp, never into the next account). Rows past the account's last
   * line become new lines at its end. When they are the cells cut with ⌘X, those are emptied
   * after, except where they were written over. One value is left to the cell's own paste
   * (use-budget-cells.tsx), unless it is a cut.
   */
  function onPasteCapture(e: React.ClipboardEvent) {
    const el = e.target as HTMLElement;
    if (!isAdmin || !(el instanceof HTMLInputElement) || el.dataset.cell === undefined) return;
    if (cellEdit.editing) return; // typing: the caret takes it
    const cell = lineCellOf(el);
    if (!cell) return;
    const text = e.clipboardData.getData("text/plain").replace(/\r?\n$/, "");
    const moving = heldCells?.cut === true && text === heldCells.text;
    const rows = text.split(/\r?\n/).map((r) => r.split("\t"));
    if (!moving && rows.length === 1 && rows[0].length === 1) return;
    e.preventDefault();
    e.stopPropagation();
    // A cut is spent once pasted; a copy stays framed, to be pasted again.
    if (moving) setHeldCells(null);
    void writes.pasteBlock(cell.line, cell.col, rows, moving ? heldCells : null);
  }

  // Rows chosen to act on: those selected whole (by their numbers, or a block across the row).
  // An account's own row is never one of them: rows act on lines (it is copied with them only
  // as the whole account, `blockAccount`).
  const rowsChosen = (): string[] => range.rows.filter((id) => !isHeaderKey(id));

  /** Rows onto the page's clipboard. Cut: the next paste moves them there instead. */
  function copyRows(ids: string[], cut: boolean) {
    if (ids.length === 0) return;
    setHeldCells(null);
    onCopy({ kind: "rows", ids, cut });
    // Let go of the choice, so the bar turns to what was copied and how to paste it.
    range.clear();
  }

  function removeRows(ids: string[]) {
    if (ids.length === 0) return;
    range.clear();
    void writes.removeRows(ids);
  }

  /** ⌘V with rows or accounts copied, in the account the caret is in (on `lineId`, or on the account's own row). */
  function pasteClip(c: BudgetClip, accountId: string | null, lineId: string | null) {
    if (c.kind === "accounts") return writes.pasteAccounts(c.ids, c.lineIds);
    if (!accountId) return;
    // Cut rows move, and the clip is then spent.
    if (c.cut) return writes.moveRows(c.ids, accountId, () => onCopy(null));
    return writes.pasteRows(c.ids, accountId, lineId);
  }

  // The sum of the block's Belopp cells, for the line beside the formula bar.
  const rangeSum =
    blockIsRows || (range.multi && range.rect && range.rect.right >= 1)
      ? (blockIsRows ? range.rows : range.lines).reduce(
          (sum, id) => sum + (ev.lineItems[id] ?? 0),
          0,
        )
      : null;
  const rangeStatus = range.multi && (
    <span className="shrink-0 px-3 py-1.5 text-xs tabular-nums text-muted">
      {rangeSum !== null && <>{t("rangeSum", { sum: fmt(rangeSum) })} - </>}
      {t("rangeCount", { count: range.count })}
    </span>
  );

  useSheetClipboard({
    sheetRef,
    // Read when a key arrives: the document listener outlives any one render.
    isEditing: () => cellEdit.editing,
    copyRange,
    // ⌘C on the one selected cell (after a block and chosen rows).
    copyCell,
    // ⌘X: the rows chosen, else the cells selected.
    cutRows: () => {
      const ids = rowsChosen();
      if (!isAdmin) return false;
      if (ids.length === 0) return cutCellsHere();
      copyRows(ids, true);
      return true;
    },
    clip,
    canPaste: isAdmin,
    onPaste: pasteClip,
    notify,
    t,
  });

  // The cell keys' reach into the block and what is chosen (use-cell-edit.ts), kept current.
  useEffect(() => {
    rangeKeys.current = {
      extend: range.extend,
      // Escape drops the block first, then what is copied or cut (its frame), as in a
      // spreadsheet.
      collapse: () => {
        if (range.collapse()) return true;
        if (accountPick) {
          setAccountPick(null);
          return true;
        }
        if (!heldCells && !clip) return false;
        setHeldCells(null);
        if (clip) onCopy(null);
        return true;
      },
      // Delete empties, as in a spreadsheet: the rows chosen keep their place with Beskrivning
      // and Belopp emptied, a block of cells is emptied. Removing rows is Ta bort in the bar.
      remove: () => {
        if (!isAdmin) return false;
        const rows = rowsChosen();
        if (rows.length > 0) {
          void writes.clearCells(rows, 0, RANGE_COLS.length - 1);
          return true;
        }
        if (!range.multi || !range.rect) return false;
        void writes.clearCells(range.lines, range.rect.left, range.rect.right);
        return true;
      },
    };
  });

  const chosen = rowsChosen();
  // Rows cut and waiting for a paste, drawn faded where they still are.
  const cutIds = new Set(clip?.kind === "rows" && clip.cut ? clip.ids : []);
  // Rows copied or cut, in runs of neighbours as drawn, each framed (sheet-section.tsx).
  const heldIds = new Set(clip?.kind === "rows" ? clip.ids : []);
  const heldRuns = runsOf(lineOrder, (id) => heldIds.has(id));
  // The accounts picked, as drawn (Intäkter, then Kostnader), from the one first picked to the last.
  const accountOrder = [...income, ...cost];
  const chosenAccounts = (() => {
    if (!accountPick) return [];
    const i = accountOrder.findIndex((a) => a.id === accountPick.from);
    const j = accountOrder.findIndex((a) => a.id === accountPick.to);
    if (i < 0 || j < 0) return [];
    return accountOrder.slice(Math.min(i, j), Math.max(i, j) + 1);
  })();

  /** The accounts picked onto the page's clipboard, number and lines: ⌘V in a sheet adds them. */
  function copyAccounts() {
    if (chosenAccounts.length === 0) return;
    onCopy({
      kind: "accounts",
      ids: chosenAccounts.map((a) => a.id),
    });
    setHeldCells(null);
    setAccountPick(null);
  }

  // Accounts copied, framed from the name on their own row to the Belopp of their last line.
  // With only some of its lines copied, the frame ends at the last of those.
  const heldAccounts =
    clip?.kind === "accounts"
      ? cc.accounts
          .filter((a) => clip.ids.includes(a.id))
          .map((a) => {
            const lines = linesOf(a).filter((l) => !clip.lineIds || clip.lineIds.includes(l.id));
            return { id: a.id, lastLine: lines.at(-1)?.id ?? null };
          })
      : [];

  /** A press on an account's own number: picks the account (Shift: the accounts to it), and a drag picks those it passes over. */
  function pressAccountNumber(e: React.PointerEvent, account: Account) {
    if (e.button !== 0) return;
    e.preventDefault();
    // ⌘-click: the account's own row joins the rows selected (or leaves), as a line's does, so
    // an account is copied with just the lines picked beside it.
    if (e.metaKey || e.ctrlKey) {
      setAccountPick(null);
      range.toggleRow(headerKey(account.id));
      return;
    }
    range.clear();
    const from = e.shiftKey && accountPick ? accountPick.from : account.id;
    setAccountPick({ from, to: account.id });
    // Dragged on, over other accounts' rows: they join, as rows do under a dragged row number.
    const move = (ev: PointerEvent) => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const over =
        el?.closest<HTMLElement>("tr[data-account-row]")?.dataset.accountRow ??
        el?.closest<HTMLElement>("tr[data-line]")?.dataset.account;
      if (over && sheetRef.current?.contains(el))
        setAccountPick((p) => (p && p.to !== over ? { ...p, to: over } : p));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  // `order` is the account's lines as the row now stands among them. A copy ends when one
  // of its rows moves, or another row is slotted in between them: either way it is no longer
  // the rows that were copied, as they sat together.
  function letGoOfCopy(lineId: string, order: string[]) {
    const changes = (held: string[]) => held.includes(lineId) || landsInside(order, lineId, held);
    if (clip?.kind === "rows" && changes(clip.ids)) onCopy(null);
    if (heldCells && changes(heldCells.lines)) setHeldCells(null);
    // A selected block is bounded by its corner rows, so a row slotted in would join it.
    range.clear();
  }

  /** A press on a line's number: a click selects the row (Shift: the rows to it, ⌘: adds it), a drag moves it. */
  function pressRowNumber(e: React.PointerEvent, li: LineItem) {
    if (e.button !== 0) return;
    // ⌘-click (Ctrl elsewhere): the row joins the selection, or leaves it, and nothing is dragged.
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      range.toggleRow(li.id);
      return;
    }
    const shift = e.shiftKey;
    const select = () => range.selectRows(li.id, shift);
    if (!isAdmin) {
      e.preventDefault();
      select();
      return;
    }
    lineDrag.start(e, li.id, select);
  }

  // Comments go on a locked budget too (the routes skip the write lock), so neither waits on isAdmin.
  async function postComment(target: CommentTarget, body: string) {
    if (target.kind === "account")
      return api<Comment>(
        `/api/budget-accounts/${target.accountId}/comments`,
        "POST",
        { body },
        (b, comment) =>
          withComment(b, { accountId: target.accountId }, { ...comment, field: null }),
      );
    return api<Comment>(
      `/api/budget-line-items/${target.lineId}/comments`,
      "POST",
      { body, field: target.field },
      (b, comment) => withComment(b, { lineId: target.lineId }, comment),
    );
  }
  function deleteComment(id: string) {
    return api(`/api/budget-comments/${id}`, "DELETE", undefined, (b) => withoutComment(b, id));
  }

  /**
   * Right-click on a cell that takes comments (an account's number, a line's Beskrivning or
   * Belopp): comment on it. While a cell is being written in, the browser's own menu stays (paste,
   * spelling). Someone who may only read gets the menu only where there is something to read.
   */
  function onContextMenu(e: React.MouseEvent) {
    const el = e.target as HTMLElement;
    if (el.matches("input, textarea") && el === document.activeElement && cellEdit.editing) return;
    const td = el.closest<HTMLElement>("td[data-comment-field]");
    const tr = td?.closest<HTMLElement>("tr[data-line], tr[data-account-row]");
    if (!td || !tr) return;
    const target: CommentTarget = tr.dataset.line
      ? { kind: "line", lineId: tr.dataset.line, field: td.dataset.commentField as CommentField }
      : { kind: "account", accountId: tr.dataset.accountRow! };
    const count = commentsAt(cc, target).length;
    if (count === 0 && !canComment) return;
    e.preventDefault();
    comments.close();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      anchor: td,
      target,
      label: count ? t("cellComments", { count }) : t("commentCell"),
    });
  }

  // Gathered once for the four nested table levels (see ./sheet-context).
  const sheet: SheetValue = {
    cc,
    record,
    ccCode,
    columns,
    grid,
    ev,
    accounts,
    adjustments,
    compare,
    showCompare,
    isAdmin,
    canComment,
    userId,
    renderCell,
    renderFormula,
    api,
    date,
    narrow,
    gut,
    del,
    gutWidth: GUT_W,
    actionsWidth: ACT_W,
    staticWidth,
    t,
    tCol,
    tRam,
    tChanges,
    tGroup,
    tAlloc,
    tBook,
    income,
    cost,
    totals,
    compareTotals,
    compareAccounts,
    badAccount,
    badLine,
    liUrl,
    accountOptionsFor,
    pressRowNumber,
    pressAccountNumber,
    accountPicked: (id: string) => chosenAccounts.some((a) => a.id === id),
    pickedAccounts: chosenAccounts.length
      ? {
          first: chosenAccounts[0].id,
          last: chosenAccounts[chosenAccounts.length - 1].id,
          lastLine: linesOf(chosenAccounts[chosenAccounts.length - 1]).at(-1)?.id ?? null,
        }
      : null,
    draggingLineId: lineDrag.draggingId,
    linesOf,
    liftRef: lineDrag.rowRef,
    draft,
    setDraft,
    createLine,
    createAccount,
    comments,
    commentDraft,
    postComment,
    deleteComment,
    range,
    editing: cellEdit.editing,
    cutIds,
    heldRuns,
    heldAccounts,
    heldCells,
  };

  return (
    <SheetProvider value={sheet}>
      {/* The mouse handlers delegate for the cells inside, which have their own keyboard
          (use-cell-edit.ts): the wrapper itself is not something to operate. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        ref={sheetRef}
        {...cellEdit.props}
        onContextMenu={onContextMenu}
        onPasteCapture={onPasteCapture}
        onMouseDown={(e) => {
          // Anything but an account's number lets go of picked accounts (portals aside).
          const el = e.target as Element;
          if (sheetRef.current?.contains(el) && !el.closest("[data-account-number]"))
            setAccountPick(null);
          range.onMouseDown(e);
        }}
        onFocus={(e) => {
          if (sheetRef.current?.contains(e.target as Node)) setAccountPick(null);
          range.onFocus(e);
        }}
      >
        <SummaryStrip
          changeImpact={changeImpact}
          compareOnPhone={compareOnPhone}
          onCompareOnPhone={setCompareOnPhone}
        />
        {isAdmin && (
          <SheetSelectionBar
            blockLines={blockAccount?.lines ?? null}
            accounts={chosenAccounts.length}
            rows={chosen}
            cells={range.multi ? range.count : 0}
            clip={clip}
            onCopy={copyRange}
            onCopyRows={(cut) => copyRows(chosen, cut)}
            onRemoveRows={() => removeRows(chosen)}
            onLetGoOfCells={() => setHeldCells(null)}
            onLetGoOfClip={() => onCopy(null)}
          />
        )}
        <SheetHead changeImpact={changeImpact} formulaBar={formulaBar} rangeStatus={rangeStatus} />

        <SheetGrid
          sections={[
            {
              kind: "INCOME",
              label: tRam("income"),
              accts: income,
              ghosts: ghostAccounts.filter((a) => a.kind === "INCOME"),
            },
            {
              kind: "COST",
              label: tRam("costs"),
              accts: cost,
              ghosts: ghostAccounts.filter((a) => a.kind === "COST"),
            },
          ]}
        />
      </div>
      <CommentPanel />
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} label={t("comments")} onClose={() => setMenu(null)}>
          <MenuItem onClick={() => comments.open(menu.target, menu.anchor)}>
            <IconComment className="size-4 text-muted" />
            {menu.label}
          </MenuItem>
        </ContextMenu>
      )}
    </SheetProvider>
  );
}
