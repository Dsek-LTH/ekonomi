"use client";

// What can be done with the chosen rows (by their numbers, or a block of cells over several rows), floating at the
// foot of the screen as on the other lists (SelectionBar). Accounts win, as a copy takes them over their rows; they
// can only be copied from here. With nothing chosen, it says what is copied and the key that pastes it.
import { SelectionBar } from "@/components/selection-bar";
import { Button } from "@/components/ui/button";
import { IconCopy, IconPaste, IconScissors, IconTrash, IconX } from "@/components/ui/icons";
import { Kbd } from "@/components/ui/kbd";
import type { BudgetClip } from "./budget-types";
import { useSheet } from "./sheet-context";

export function SheetSelectionBar({
  accounts,
  blockLines,
  rows,
  cells,
  clip,
  onCopy,
  onCopyRows,
  onRemoveRows,
  onLetGoOfCells,
  onLetGoOfClip,
}: {
  /** How many accounts are picked by their numbers. */
  accounts: number;
  /** The lines of a block that takes an account's own row with them, or null for no such block. */
  blockLines: string[] | null;
  /** Lines chosen whole. */
  rows: string[];
  /** How many cells are in the block, 0 for none or a single one. */
  cells: number;
  clip: BudgetClip | null;
  onCopy: () => void;
  onCopyRows: (cut: boolean) => void;
  onRemoveRows: () => void;
  onLetGoOfCells: () => void;
  onLetGoOfClip: () => void;
}) {
  const { t, heldCells } = useSheet();

  const copy = (onClick: () => void) => (
    <Button iconOnly={t("copyMarked")} onClick={onClick} title={`${t("copyMarked")} (⌘/Ctrl+C)`}>
      <IconCopy className="size-4" />
    </Button>
  );
  const letGo = (onClick: () => void) => (
    <>
      <PasteKey label={t("paste")} />
      <Button iconOnly={t("clearClipboard")} variant="ghost" onClick={onClick}>
        <IconX className="size-4" />
      </Button>
    </>
  );

  if (accounts > 0 || blockLines)
    return (
      <SelectionBar
        count={blockLines ? 1 : accounts}
        label={(count) =>
          blockLines
            ? t("markedAccountRows", { count: blockLines.length })
            : t("markedAccounts", { count })
        }
      >
        {copy(onCopy)}
      </SelectionBar>
    );

  // A block of cells, not whole rows: only its values can be taken.
  if (rows.length === 0 && cells > 0)
    return (
      <SelectionBar count={cells} label={(count) => t("markedCells", { count })}>
        {copy(onCopy)}
      </SelectionBar>
    );

  // The frame on the sheet shows where the cells are; a cut is also faded there.
  if (rows.length === 0 && heldCells)
    return (
      <SelectionBar
        count={heldCells.lines.length * (heldCells.right - heldCells.left + 1)}
        label={(count) => t("heldCells", { count })}
      >
        {letGo(onLetGoOfCells)}
      </SelectionBar>
    );

  if (rows.length === 0 && clip)
    return (
      <SelectionBar
        count={clip.ids.length}
        label={(count) =>
          clip.kind === "rows"
            ? t("heldRows", { count })
            : clip.lineIds
              ? t("heldAccountRows", { count: clip.lineIds.length })
              : t("heldAccounts", { count })
        }
      >
        {letGo(onLetGoOfClip)}
      </SelectionBar>
    );

  return (
    <SelectionBar count={rows.length} label={(count) => t("markedRows", { count })}>
      <Button iconOnly={t("removeMarked")} variant="secondary" onClick={onRemoveRows}>
        <IconTrash className="size-4" />
      </Button>
      <Button
        iconOnly={t("cutMarked")}
        variant="secondary"
        onClick={() => onCopyRows(true)}
        title={`${t("cutMarked")} (⌘/Ctrl+X)`}
      >
        <IconScissors className="size-4" />
      </Button>
      {copy(() => onCopyRows(false))}
    </SelectionBar>
  );
}

/** How to paste what is copied: the paste icon, the word and its key, as a hint (not a button). */
function PasteKey({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted">
      <IconPaste className="size-4" />
      {label}
      <Kbd k="V" />
    </span>
  );
}
