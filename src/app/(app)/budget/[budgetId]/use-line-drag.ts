"use client";

// Reordering a line by hand, within its account or onto another one, with the row drag shared with the kontering
// (lib/ui/use-row-drag.ts). The sheet's table keeps separate borders (sheet-section.tsx) so a carried row takes its
// column rules with it.
import { useState, type RefObject } from "react";
import { belowMiddle, placeAmong, useRowDrag } from "@/lib/ui/use-row-drag";
import type { Account, BudgetCC, LineItem } from "./budget-types";

interface LineDrag {
  id: string;
  fromAccountId: string;
  accountId: string;
  ids: Record<string, string[]>;
  before: Record<string, string[]>;
}

export function useLineDrag({
  cc,
  sheetRef,
  save,
  onMoved,
}: {
  cc: BudgetCC;
  sheetRef: RefObject<HTMLDivElement | null>;
  /** Save the account's lines in this order, a line from another account among them. */
  save: (accountId: string, ids: string[]) => Promise<unknown>;
  /** A line landed somewhere new: `order` is its account's lines as they now stand. */
  onMoved: (lineId: string, order: string[]) => void;
}) {
  // The placement to draw: the drag's while in the air, and until the saved sheet returns
  // (else the sheet would spring back during the save).
  const [placement, setPlacement] = useState<Record<string, string[]> | null>(null);
  // Every row by id, since a placement can hold a row carried out of its server account.
  const lineById = new Map(cc.accounts.flatMap((a) => a.lineItems.map((l) => [l.id, l] as const)));

  function linesOf(account: Account): LineItem[] {
    const ids = placement?.[account.id];
    if (!ids) return account.lineItems;
    return ids.map((id) => lineById.get(id)).filter((l): l is LineItem => Boolean(l));
  }

  function place(d: LineDrag, accountId: string, overId: string | null, after: boolean) {
    const list = d.ids[accountId];
    if (!list) return;
    const ids: Record<string, string[]> = {};
    for (const [key, l] of Object.entries(d.ids)) ids[key] = l.filter((x) => x !== d.id);
    ids[accountId] = placeAmong(list, d.id, overId, after);
    if (accountId === d.accountId && ids[accountId].join() === d.ids[accountId].join()) return;
    d.ids = ids;
    d.accountId = accountId;
    setPlacement(ids);
  }

  const lineDrag = useRowDrag<LineDrag>({
    begin: (id) => {
      const ids: Record<string, string[]> = {};
      for (const a of cc.accounts) ids[a.id] = linesOf(a).map((l) => l.id);
      const from = cc.accounts.find((a) => ids[a.id].includes(id))?.id ?? "";
      setPlacement(ids);
      return { id, fromAccountId: from, accountId: from, ids, before: ids };
    },
    over: (d, under, pointer) => {
      const over = under?.closest<HTMLElement>("tr[data-line]");
      const zone = under?.closest<HTMLElement>("tbody[data-drop-account]")?.dataset.dropAccount;
      if (over) {
        if (over.dataset.line !== d.id && over.dataset.account)
          place(d, over.dataset.account, over.dataset.line!, belowMiddle(over, pointer.y));
      } else if (zone) {
        // The rest of an account is split at its rows: the heading takes the row first, and
        // anything under the rows (Summa, the new-row line) takes it last. The boundary
        // between two accounts is then the same going up as going down.
        const head = under?.closest("tr[data-account-row]");
        const first = (d.ids[zone] ?? []).find((x) => x !== d.id) ?? null;
        place(d, zone, head ? first : null, false);
      }
    },
    // Saved once on drop, in one request even across accounts (see the reorder endpoint).
    // The placement stands until the save lands.
    drop: (d) => {
      const to = d.accountId;
      const moved = to !== d.fromAccountId || d.ids[to].join() !== d.before[to].join();
      if (!moved) {
        setPlacement(null);
        return;
      }
      // A copy is of rows where they stood: moving one of them ends it (and its frame), so a
      // copy never comes to span two accounts. The same for cells on the row moved.
      onMoved(d.id, d.ids[to]);
      const ids = d.ids[to];
      void save(to, ids).then(() => setPlacement(null));
    },
    cancel: () => setPlacement(null),
    // Held inside the accounts, headings and Summa included. Not inside the line rows: with
    // every account above it empty, the dragged row is the first line row and could not rise.
    bounds: () => {
      const zones = sheetRef.current?.querySelectorAll<HTMLElement>("tbody[data-drop-account]");
      if (!zones || zones.length === 0) return null;
      return {
        top: zones[0].getBoundingClientRect().top,
        bottom: zones[zones.length - 1].getBoundingClientRect().bottom,
      };
    },
  });

  return {
    lineById,
    linesOf,
    start: lineDrag.start,
    draggingId: lineDrag.draggingId,
    rowRef: lineDrag.rowRef,
  };
}
