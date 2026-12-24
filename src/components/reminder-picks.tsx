"use client";

// Ticking rows on a list to remind somebody: row boxes, select-all, the "Påminn" bar and its dialog. The same
// on every list that offers it. Ticks are for the rows on screen; paging or filtering leaves hidden boxes behind.
// A list can tick rows for other things too (`pickable`, `actions`): the utlägg list's receipt download. Then every
// pickable row has a box, and "Påminn" goes to the ticked rows that can be reminded about.
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { SelectionBar } from "@/components/selection-bar";
import { Checkbox } from "@/components/ui/checkbox";
import type { Column } from "@/components/ui/data-table";
import { ReminderDialog } from "@/components/reminder-dialog";
import type { ReminderSubject } from "@/lib/domain/reminders";
import { IconMail, IconX } from "@/components/ui/icons";

export function useReminderPicks<T>({
  rows,
  enabled,
  subject,
  rowId,
  remindable,
  rowLabel,
  pickable,
  actions,
}: {
  rows: readonly T[];
  /** Holds SEND_REMINDERS. Without it there is no column and no button. */
  enabled: boolean;
  subject: ReminderSubject;
  rowId: (row: T) => string;
  /** Whether this row gets a box. See lib/domain/reminders.ts for the rules. */
  remindable: (row: T) => boolean;
  /** What the box is called to a screen reader: the row's name. */
  rowLabel: (row: T) => string;
  /** Rows that get a box for `actions`, whether or not they can be reminded about. Absent: only remindable rows. */
  pickable?: (row: T) => boolean;
  /** More buttons for the bar, given the ticked rows. `main` when there is no Påminn after them to be the main one. */
  actions?: (ticked: T[], opts: { main: boolean }) => React.ReactNode;
}): {
  /** Hidden when not `enabled`, so it can sit first in any list's columns. */
  column: Column<T>;
  /** The bar at the foot of the screen while something is ticked. Render it
   *  anywhere on the page: it portals itself. */
  bar: React.ReactNode;
  /** Render it anywhere on the page. Null while closed. */
  dialog: React.ReactNode;
} {
  const t = useTranslations("expenses.reminders");
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState(false);

  // The callers' functions are inline, so new on every render. The rows are what changes.
  const remindableIds = useMemo(
    () => (enabled ? rows.filter(remindable).map(rowId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, rows],
  );
  const picksMore = Boolean(pickable);
  const choosable = useMemo(
    () =>
      pickable
        ? rows.filter((r) => pickable(r) || remindableIds.includes(rowId(r))).map(rowId)
        : remindableIds,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, remindableIds, picksMore],
  );
  const ticked = useMemo(() => picked.filter((id) => choosable.includes(id)), [picked, choosable]);
  /** The ticked rows Påminn goes to. All of them unless the list ticks for other things too. */
  const toRemind = ticked.filter((id) => remindableIds.includes(id));
  // Generic words for the boxes when they are not only for reminding.
  const pickAllLabel = pickable ? t("pickAllRows") : t("pickAll");
  const pickLabel = (label: string) => (pickable ? t("pickRow", { label }) : t("pick", { label }));

  const column = useMemo<Column<T>>(
    () => ({
      key: "remind",
      header: (
        <Centred>
          <Checkbox
            checked={choosable.length > 0 && ticked.length === choosable.length}
            indeterminate={ticked.length > 0 && ticked.length < choosable.length}
            onChange={() => setPicked(ticked.length === choosable.length ? [] : choosable)}
            label={pickAllLabel}
          />
        </Centred>
      ),
      className: "w-10 align-middle",
      hidden: !enabled && !pickable,
      // Not on a phone: picking many is a desk job, and there the row is one tap that opens it.
      mobile: "hide",
      cell: (row: T) => {
        const id = rowId(row);
        return choosable.includes(id) ? (
          // `z-10` to sit above the row's link, which DataTable stretches over the whole row (see budget-list-client.tsx).
          <Centred>
            <Checkbox
              className="z-10"
              checked={ticked.includes(id)}
              onChange={() =>
                setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
              }
              label={pickLabel(rowLabel(row))}
            />
          </Centred>
        ) : null;
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, pickable, choosable, ticked, t],
  );

  return {
    column,
    // Only while something is ticked. See SelectionBar.
    bar: (
      <SelectionBar count={ticked.length} label={(count) => t("picked", { count })}>
        <Button iconOnly={t("clearPicked")} variant="quiet" onClick={() => setPicked([])}>
          <IconX className="size-4" />
        </Button>
        {actions?.(
          rows.filter((r) => ticked.includes(rowId(r))),
          { main: toRemind.length === 0 },
        )}
        {/* Counted only when it reaches fewer than are ticked, so "Påminn (2)" says which part it is. */}
        {toRemind.length > 0 && (
          <Button onClick={() => setOpen(true)}>
            <IconMail className="size-4" />
            {toRemind.length < ticked.length
              ? t("remindSome", { count: toRemind.length })
              : t("remindPicked")}
          </Button>
        )}
      </SelectionBar>
    ),
    dialog: open ? (
      <ReminderDialog
        {...(subject === "expense" ? { expenseIds: toRemind } : { transactionIds: toRemind })}
        onClose={() => setOpen(false)}
        onSent={() => setPicked([])}
      />
    ) : null,
  };
}

/** A box centred in its cell both ways. A block-level flex row has no text baseline to sit on. */
function Centred({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center justify-center">{children}</div>;
}
