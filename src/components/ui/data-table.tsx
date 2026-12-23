"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { MultiCombobox } from "./combobox";
import { EmptyNote } from "./empty-state";
import { AmountInput } from "./amount-input";
import { DateInput, FieldAction, FieldGroup } from "./field";
import { Menu, MenuItem, MenuSeparator } from "./menu";
import { SearchInput } from "./search-input";
import { IconCheck, IconChevronLeft, IconChevronRight, IconDots, IconFilter } from "./icons";
import { FilterTabs, PILL_COUNT } from "./filter-tabs";
import { IconButton } from "./icon-button";
import { Button, SOFT_FILL, PlainButton } from "./button";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "./modal";
import {
  type PageSize,
  type ServerControls,
  type TableControlState,
} from "@/lib/data/use-list-query";
import { CELL_X, HEAD_ROW, NUM, TD, TH } from "@/lib/ui/table-style";

// md is where the sidebar becomes a 64px rail (components/shell/app-shell.tsx) and rows become phone cards. Move both together.

// A tab (segmented filter). The value goes in the URL; the first option is the default.
export type TabOption = {
  value: string;
  label: string;
  badge?: number;
  /** Count is work waiting on the reader (drawn pink), otherwise a grey tally. */
  waiting?: boolean;
};

export type TabFilter = TabOption[];

// A dropdown filter over one dimension. Picked options are OR-ed; none picked means no narrowing (unlike `tabs`).
export type SelectFilter = {
  label: string;
  options: { value: string; label: string }[];
  /** A heading the dropdown sits under in the filter panel ("Kontering"). Unset joins the dates and amounts at the top. */
  group?: string;
};

/** Several dropdowns along different dimensions. They share one `picks` list, so option values must be unique across them. OR-ed within a filter, AND-ed across. */
export type SelectFilters = SelectFilter | SelectFilter[];

const asFilters = (filter: SelectFilters | undefined): SelectFilter[] =>
  filter ? (Array.isArray(filter) ? filter : [filter]) : [];

/** One dropdown over the part of `picks` that belongs to it; a change replaces only those. */
function FilterPicker({
  filter,
  controls,
  size,
  className,
}: {
  filter: SelectFilter;
  controls: TableControlState;
  size?: "sm" | "md";
  className?: string;
}) {
  const own = new Set(filter.options.map((o) => o.value));
  return (
    <MultiCombobox
      size={size}
      className={className}
      options={filter.options}
      values={controls.picks.filter((v) => own.has(v))}
      onChange={(next) =>
        controls.setPicks([...controls.picks.filter((v) => !own.has(v)), ...next])
      }
      placeholder={filter.label}
      aria-label={filter.label}
    />
  );
}

/**
 * The filter panel's fields, a label above each, on a grid so they line up in columns. The dates, the amounts and the
 * ungrouped dropdowns come first; each named group follows under its heading and a rule. A range is one field holding
 * its two ends. The same fields fill the phone's dialog, a column of them.
 */
function FilterFields({
  filters,
  controls,
  hasDate,
  amountRange,
  size,
  className,
  end,
}: {
  filters: SelectFilter[];
  controls: TableControlState;
  hasDate: boolean;
  amountRange: boolean;
  size?: "sm" | "md";
  /** The grid's columns. */
  className: string;
  /** After the last field, in its own cell (the panel's Rensa). */
  end?: React.ReactNode;
}) {
  const t = useTranslations("common.table");
  const groups: { label?: string; filters: SelectFilter[] }[] = [];
  for (const f of filters) {
    const group = groups.find((g) => g.label === f.group);
    if (group) group.filters.push(f);
    else groups.push({ label: f.group, filters: [f] });
  }
  // The dates and amounts head the first, unnamed group, whether or not a dropdown joins them.
  if ((hasDate || amountRange) && (groups.length === 0 || groups[0].label !== undefined)) {
    groups.unshift({ filters: [] });
  }

  const pickers = (fs: SelectFilter[]) =>
    fs.map((f) => (
      <FieldGroup key={f.label} label={f.label}>
        <FilterPicker filter={f} controls={controls} size={size} />
      </FieldGroup>
    ));

  return (
    <div className="space-y-4">
      {groups.map((g, i) => (
        <section key={g.label ?? ""} aria-label={g.label}>
          {g.label && (
            <h3 className="mb-2 flex items-center gap-3 text-xs font-medium text-muted after:flex-1 after:border-t after:border-divider">
              {g.label}
            </h3>
          )}
          <div className={cn("grid gap-x-6 gap-y-3", className)}>
            {i === 0 && hasDate && (
              <FieldGroup label={t("dateRange")}>
                <div className="flex items-center gap-2">
                  <DateInput
                    size={size}
                    width="full"
                    tight
                    className="min-w-0 flex-1"
                    value={controls.dateFrom}
                    onChange={(e) => controls.setDateFrom(e.target.value)}
                    aria-label={t("dateFromTitle")}
                    placeholder={t("dateFrom")}
                  />
                  <span className="text-xs text-muted">-</span>
                  <DateInput
                    size={size}
                    width="full"
                    tight
                    className="min-w-0 flex-1"
                    value={controls.dateTo}
                    onChange={(e) => controls.setDateTo(e.target.value)}
                    aria-label={t("dateToTitle")}
                    placeholder={t("dateTo")}
                  />
                </div>
              </FieldGroup>
            )}
            {i === 0 && amountRange && (
              <FieldGroup label={t("amountRange")}>
                <div className="flex items-center gap-2">
                  <AmountInput
                    size={size}
                    width="full"
                    className="min-w-0 flex-1"
                    value={controls.amountMin}
                    onChange={controls.setAmountMin}
                    aria-label={t("amountFrom")}
                    placeholder={t("dateFrom")}
                    suffix="kr"
                  />
                  <span className="text-xs text-muted">-</span>
                  <AmountInput
                    size={size}
                    width="full"
                    className="min-w-0 flex-1"
                    value={controls.amountMax}
                    onChange={controls.setAmountMax}
                    aria-label={t("amountTo")}
                    placeholder={t("dateTo")}
                    suffix="kr"
                  />
                </div>
              </FieldGroup>
            )}
            {pickers(g.filters)}
            {i === groups.length - 1 && end && <div className="flex items-end">{end}</div>}
          </div>
        </section>
      ))}
    </div>
  );
}

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  // Comparable value; the flags below opt it into sorting, search and date filtering.
  value?: (row: T) => string | number;
  sortable?: boolean;
  searchable?: boolean;
  dateRange?: boolean;
  align?: "left" | "right" | "center";
  className?: string; // extra classes applied to both <th> and <td>
  hidden?: boolean; // drop the column entirely (e.g. role-dependent)
  // Where the column lands in the phone card. `className` is not applied there (table geometry).
  mobile?: MobileSlot;
  /** Order within its phone slot: lower first, unset is 0. */
  mobileOrder?: number;
  /** What the column shows on a phone where that differs from `cell`. */
  mobileCell?: (row: T) => React.ReactNode;
  /** The table's first breakpoint showing the column. Below it the column is dropped, so a narrow laptop gets the columns that matter instead of a side scroll. Unset shows it at every width the table renders. */
  from?: "lg" | "xl";
}

// Whole class names, so Tailwind sees them.
const FROM_CLS = { lg: "hidden lg:table-cell", xl: "hidden xl:table-cell" } as const;

//   title    - what the row is. One column.
//   trailing - the figure opposite it, usually the amount. One column.
//   meta     - who or what, and when: at most two columns, joined by a comma
//              into the muted second line. The header is announced to a screen
//              reader and shown to nobody, so a cell here has to read on its
//              own: "24 st", not "24".
//   status   - a tag opposite the second line. One column.
//   actions  - a button at the right-hand end, for the one thing a row is
//              waiting on ("Redovisa"). Rarely more than one.
//   select   - a checkbox for picking rows to act on together. Shown only after the
//              list's Välj button, when tapping a row ticks it instead of opening it.
//   hide     - not on a phone. The default: everything else is on the page the
//              row opens, or in the table on a wider screen.
// Unset means hide. If no column claims title, the first one is used.
type MobileSlot = "title" | "trailing" | "meta" | "status" | "actions" | "select" | "hide";

const alignCls = (a?: Column<unknown>["align"]) =>
  a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left";

// Head row, cell sizes and the figure column: one density for every read table (lib/ui/table-style.ts).
/** A right-aligned column is a column of figures, so it gets NUM's width and never wraps. */
const numCls = (a?: Column<unknown>["align"]) => (a === "right" ? NUM : undefined);

type MobileGroups<T> = {
  title: Column<T> | undefined;
  trailing: Column<T>[];
  meta: Column<T>[];
  status: Column<T>[];
  actions: Column<T>[];
  select: Column<T>[];
};

function mobileSlots<T>(cols: Column<T>[]): MobileGroups<T> {
  const visible = cols.filter((c) => c.mobile && c.mobile !== "hide");
  const title = visible.find((c) => c.mobile === "title") ?? cols.find((c) => c.mobile !== "hide");
  const inSlot = (slot: MobileSlot) =>
    visible
      .filter((c) => c !== title && c.mobile === slot)
      .sort((a, b) => (a.mobileOrder ?? 0) - (b.mobileOrder ?? 0));
  return {
    title,
    trailing: inSlot("trailing"),
    meta: inSlot("meta"),
    status: inSlot("status"),
    actions: inSlot("actions"),
    select: inSlot("select"),
  };
}

// A cell that renders nothing would leave a labelled blank line in the card.
const isBlank = (node: React.ReactNode) => node == null || node === false || node === "";

export function DataTable<T>({
  columns,
  rows,
  controls,
  tabs,
  filter,
  amountRange = false,
  summary,
  action,
  actionPanel,
  compactAction = false,
  phoneMenu,
  searchPlaceholder,
  rowKey,
  rowClassName,
  rowHref,
  rowScroll = true,
  onRowClick,
  expansion,
  expandAll,
  empty,
  bare = false,
}: {
  columns: Column<T>[];
  rows: T[];
  // ServerControls specifically: the browser-side useTableControls is a compile error here.
  controls: ServerControls;
  tabs?: TabFilter;
  filter?: SelectFilters;
  /** Belopp från and till in the filter row. The server reads them as `min` and `max` (amountRangeFilter in lib/data/list-query.ts). */
  amountRange?: boolean;
  /** A figure about the whole list (e.g. "Lagervärde 48 312 kr"), at the end of the tab row or toolbar. Never an action: those go in `action`. */
  summary?: React.ReactNode;
  /** The list's own action ("Nytt utlägg"), at the right end of the toolbar. The only place a list's action goes. */
  action?: React.ReactNode;
  /** What `action` opened in place, drawn under the toolbar. */
  actionPanel?: React.ReactNode;
  /** `action` is a button or two that draw as icons below sm: on a phone it joins the search's row instead of taking
   *  a row of its own, so the list's head is one row shorter. */
  compactAction?: boolean;
  /** MenuItems for the phone's ⋯ beside the search, under Välj: what `action` holds besides its main step (a
   *  download), which the caller hides below md. */
  phoneMenu?: React.ReactNode;
  searchPlaceholder?: string;
  rowKey: (row: T) => string;
  rowClassName?: (row: T) => string | undefined;
  /** Where a row goes when opened: the title becomes a real link (keyboard, new tab) and the whole row stays clickable. */
  rowHref?: (row: T) => string;
  /** Whether following a row's link scrolls to the top. Off for rows that open a panel beside the list. */
  rowScroll?: boolean;
  /** Before a row's link is followed. `preventDefault()` on the event keeps the page where it is (the Inkorg reopens
   *  a folded receipt this way instead of navigating). */
  onRowClick?: (row: T, e: React.MouseEvent) => void;
  /** What sits under a row when opened. A row returning nothing gets no chevron. */
  expansion?: (row: T) => React.ReactNode;
  expandAll?: boolean;
  /** A string, not a node: the table wraps it in an EmptyNote, and a <p> inside <p> breaks hydration. */
  empty?: string;
  /** No search and no pager: the caller knows every row is on the one page (ClientDataTable's quietWhenShort). */
  bare?: boolean;
}) {
  const t = useTranslations("common.table");
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setOpened((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const cols = useMemo(() => columns.filter((c) => !c.hidden), [columns]);
  const slots = useMemo(() => mobileSlots(cols), [cols]);

  const activeTab = tabs?.find((o) => o.value === controls.tab) ?? tabs?.[0];

  const data = rows;
  const pageRows = rows;
  const totalItems = controls.total;

  const hasText = !bare && cols.some((c) => c.searchable);
  const hasTabs = !!tabs && tabs.length > 0;
  const toolbarSummary = !hasTabs && !!summary;
  const hasDate = cols.some((c) => c.dateRange);

  // Below sm the narrowing folds into one button with a count badge (so a forgotten filter stays visible); the search stays out. From sm the controls sit in the row.
  const [filtering, setFiltering] = useState(false);
  // On a phone a row is one tap that opens it. Picking rows is a mode of its own, behind Välj.
  const canChoose = slots.select.length > 0;
  const [choosing, setChoosing] = useState(false);
  const filters = asFilters(filter);
  const activeFilters =
    controls.picks.length +
    (controls.dateFrom ? 1 : 0) +
    (controls.dateTo ? 1 : 0) +
    (controls.amountMin ? 1 : 0) +
    (controls.amountMax ? 1 : 0);
  const canFilter = filters.length > 0 || hasDate || amountRange;
  // From sm the filters are a row under the toolbar, behind the Filter button beside the search. Open at first when
  // a filter is already on (a shared link), so what narrows the list is in sight.
  const [filtersOpen, setFiltersOpen] = useState(() => activeFilters > 0);

  // [&>*]: reaches whatever the caller passed (Button, link, Menu wrapper). On a phone the action fills its own row,
  // or, compact, sits at the end of the search's row at its own width.
  const actionBox = (
    <div
      data-tour="list-action"
      className={cn(
        // `list-action`: its primary button is the white pill with its icon in a pink disc, as every primary is.
        "list-action",
        "flex items-center gap-2 sm:order-5 sm:[&>*]:flex-none",
        // The list's action is a pill on every page, among the pills of its toolbar (search, Filter, tabs). Set here
        // rather than on each page's button, so none is left square. Menus and dialogs it opens are portalled to
        // <body>, out of this box, so they keep their own corners.
        "[&_a]:rounded-full [&_button]:rounded-full",
        compactAction ? "shrink-0" : "[&>*]:flex-1",
        !toolbarSummary && "sm:ml-auto",
      )}
    >
      {action}
    </div>
  );

  const head = (
    <thead>
      <tr className={HEAD_ROW}>
        {cols.map((c) =>
          c.value && c.sortable ? (
            <SortableHeader
              key={c.key}
              sortKey={c.key}
              controls={controls}
              className={cn(
                TH,
                alignCls(c.align),
                numCls(c.align),
                c.from && FROM_CLS[c.from],
                c.className,
              )}
            >
              {c.header}
            </SortableHeader>
          ) : (
            <th
              key={c.key}
              className={cn(
                TH,
                alignCls(c.align),
                numCls(c.align),
                c.from && FROM_CLS[c.from],
                c.className,
              )}
            >
              {c.header}
            </th>
          ),
        )}
      </tr>
    </thead>
  );

  const hasToolbar =
    hasText ||
    hasDate ||
    amountRange ||
    filters.length > 0 ||
    toolbarSummary ||
    action ||
    canChoose;

  return (
    <>
      {/* From md the tabs and the toolbar share one line, tabs at the start and the search, Filter and the action at
          the end, as on GitHub and Linear: a row of its own for a search was mostly empty. Where the two do not fit,
          the toolbar wraps to a line of its own under the tabs, still at the end. */}
      <div className={cn(hasTabs && "md:flex md:flex-wrap md:items-center md:gap-x-4 md:px-inset")}>
        {hasTabs && (
          // No rule under the row: the head's rule is the list's one line.
          <div className="flex flex-wrap items-center justify-between gap-x-4 px-inset md:max-w-full md:px-0">
            <div className="min-w-0" data-tour="stage-tabs">
              <FilterTabs
                options={tabs.map((o) => ({
                  value: o.value,
                  label: o.label,
                  badge: o.badge,
                  waiting: o.waiting,
                }))}
                value={activeTab?.value ?? ""}
                onChange={controls.setTab}
                aria-label={t("tabsLabel")}
              />
            </div>
            {summary && (
              <div className="flex items-center gap-2 self-center py-1 text-sm">{summary}</div>
            )}
          </div>
        )}

        {hasToolbar && (
          // From sm: the filters and the search at the start, the dates and the list's action at the end, so the row is
          // weighted at both ends at any width. `order` does it, since the search shares the phone's first row with the
          // filter button.
          <div
            className={cn(
              "flex flex-col gap-2 px-inset py-3 sm:flex-row sm:flex-wrap sm:items-center",
              hasTabs && "md:ml-auto md:px-0 md:py-2",
            )}
          >
            {/* sm:contents: below sm one row with the trigger and search; from sm it dissolves. */}
            <div className="flex min-w-0 items-center gap-2 sm:contents">
              {/* With a search the phone's filter is an icon inside its end (below), so the search keeps the row. */}
              {(filters.length > 0 || hasDate || amountRange) && !hasText && (
                <PlainButton
                  onClick={() => setFiltering(true)}
                  aria-label={t("filters")}
                  title={t("filters")}
                  className={cn(
                    "flex h-9 shrink-0 items-center gap-1.5 rounded-control border px-3 text-sm font-medium transition-colors sm:hidden",
                    activeFilters > 0
                      ? cn("border-transparent", SOFT_FILL)
                      : "border-border bg-background text-muted",
                  )}
                >
                  <IconFilter className="size-4" />
                  {activeFilters > 0 && <span className="tabular-nums">{activeFilters}</span>}
                </PlainButton>
              )}

              {hasText && (
                <SearchInput
                  // A search's width, after the filters. It does not grow with the page: past this a box only gets emptier.
                  className="min-w-0 flex-1 sm:order-1 sm:w-72 sm:flex-none"
                  value={controls.query}
                  placeholder={searchPlaceholder ?? t("searchPlaceholder")}
                  onChange={(e) => controls.setQuery(e.target.value)}
                  action={
                    canFilter ? (
                      // The filters are an icon at the search's end, at every width: on a phone it opens them in a
                      // dialog, from sm the row under the toolbar. Open, it wears the pink hue, as a chosen tab does.
                      <FieldAction
                        label={t("filters")}
                        aria-expanded={filtersOpen}
                        onClick={() =>
                          window.matchMedia("(min-width: 40rem)").matches
                            ? setFiltersOpen((open) => !open)
                            : setFiltering(true)
                        }
                        className={cn(
                          "relative",
                          activeFilters > 0 && "text-foreground",
                          filtersOpen && "sm:bg-action-from/25 sm:text-foreground",
                        )}
                      >
                        <IconFilter />
                        {/* Some filter is on: the pink dot, as on the tab bar's Mer. */}
                        {activeFilters > 0 && (
                          <span className="absolute right-1 top-1 size-2 rounded-full bg-action-from" />
                        )}
                      </FieldAction>
                    ) : undefined
                  }
                />
              )}

              {/* Without a search there is nothing to set the icon in: then a Filter pill of its own. */}
              {canFilter && !hasText && (
                <PlainButton
                  onClick={() => setFiltersOpen((open) => !open)}
                  aria-expanded={filtersOpen}
                  className={cn(
                    // A pill, as the search beside it: both choose what the list shows (the radius note in globals.css).
                    "hidden h-8 shrink-0 items-center gap-1.5 rounded-full border pl-3 text-sm font-medium transition-colors sm:order-2 sm:flex",
                    // With a count, the count's edge as far from the end as from the top and bottom (filter-tabs.tsx).
                    activeFilters > 0 ? "pr-1.75" : "pr-3.5",
                    filtersOpen || activeFilters > 0
                      ? cn("border-transparent", SOFT_FILL)
                      : "border-border-control bg-background text-muted hover:text-foreground",
                  )}
                >
                  <IconFilter className="size-4" />
                  {t("filters")}
                  {activeFilters > 0 && (
                    <span className={cn(PILL_COUNT, "bg-background/70 text-foreground")}>
                      {activeFilters}
                    </span>
                  )}
                </PlainButton>
              )}

              {/* The phone's ⋯: Välj and what the list holds besides its main step. While choosing, Klar instead. */}
              {(canChoose || phoneMenu) && !choosing && (
                <Menu
                  label={t("moreActions")}
                  align="end"
                  trigger={<IconDots className="size-4" />}
                  // Hidden and pushed on the wrapper, the row's flex item: on the button it left an empty slot.
                  className={cn("shrink-0 md:hidden", !hasText && "ml-auto")}
                  triggerClassName="flex size-9 items-center justify-center rounded-control border border-border bg-background text-muted"
                >
                  {canChoose && (
                    <MenuItem onClick={() => setChoosing(true)}>
                      <IconCheck className="size-4" />
                      {t("choose")}
                    </MenuItem>
                  )}
                  {canChoose && phoneMenu && <MenuSeparator />}
                  {phoneMenu}
                </Menu>
              )}

              {canChoose && choosing && (
                <PlainButton
                  onClick={() => setChoosing(!choosing)}
                  aria-pressed={choosing}
                  className={cn(
                    "flex h-9 shrink-0 items-center rounded-control border border-transparent px-3 text-sm font-medium transition-colors md:hidden",
                    SOFT_FILL,
                    !hasText && "ml-auto",
                  )}
                >
                  {t("chooseDone")}
                </PlainButton>
              )}

              {action && compactAction && actionBox}
            </div>

            {toolbarSummary && (
              <div
                className={cn(
                  "flex min-w-0 items-center gap-2 text-sm sm:order-4",
                  !hasDate && "sm:ml-auto",
                )}
              >
                {summary}
              </div>
            )}
            {action && !compactAction && actionBox}
          </div>
        )}
      </div>

      {canFilter && (
        // The filters the Filter button opened, a row under the toolbar. From sm: a phone has them in a dialog.
        // Always drawn, so it can open and close: the grid row eases between 0fr and 1fr (the row's own height,
        // whatever it holds), the content fading with it. Closed it is inert, out of the tab order.
        <div
          inert={!filtersOpen}
          className={cn(
            "hidden transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-out-quint)] sm:grid",
            filtersOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          {/* Clipped while it moves, with a pixel of room above for a field's focus ring. */}
          <div className="min-h-0 overflow-hidden">
            <div className="px-inset pb-4 pt-px">
              <FilterFields
                filters={filters}
                controls={controls}
                hasDate={hasDate}
                amountRange={amountRange}
                size="sm"
                className="grid-cols-2 lg:grid-cols-4"
                end={
                  activeFilters > 0 ? (
                    <Button variant="ghost" size="sm" onClick={controls.clearFilters}>
                      {t("clearFilters")}
                    </Button>
                  ) : undefined
                }
              />
            </div>
          </div>
        </div>
      )}

      {actionPanel && (
        <div className="border-b border-border bg-surface px-inset py-4">{actionPanel}</div>
      )}

      {filtering && (
        <Modal label={t("filters")} onClose={() => setFiltering(false)} className="max-w-md">
          <ModalHeader title={t("filters")} />
          <ModalBody>
            <FilterFields
              filters={filters}
              controls={controls}
              hasDate={hasDate}
              amountRange={amountRange}
              className="grid-cols-1"
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="ghost" onClick={controls.clearFilters} disabled={activeFilters === 0}>
              {t("clearFilters")}
            </Button>
            <Button onClick={() => setFiltering(false)}>
              <IconCheck className="size-4" />
              {t("filtersDone")}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {data.length === 0 ? (
        // An empty list keeps its heads; on a phone the note stands alone.
        <>
          <EmptyNote size="page" className="md:hidden">
            {empty ?? t("empty")}
          </EmptyNote>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              {head}
              <tbody>
                <tr>
                  <td colSpan={cols.length}>
                    <EmptyNote size="page">{empty ?? t("empty")}</EmptyNote>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="divide-y divide-divider border-t border-divider md:hidden">
            {pageRows.map((row) => {
              const key = rowKey(row);
              const under = expansion?.(row);
              const open = Boolean(under) && (expandAll || opened.has(key));
              return (
                <div key={key}>
                  <MobileRow
                    row={row}
                    slots={slots}
                    className={rowClassName?.(row)}
                    href={rowHref?.(row)}
                    scroll={rowScroll}
                    onClick={onRowClick && ((e) => onRowClick(row, e))}
                    choosing={choosing}
                  />
                  {under && (
                    <PlainButton
                      onClick={() => toggle(key)}
                      aria-expanded={open}
                      className="flex w-full items-center gap-1.5 px-inset pb-3 text-xs text-muted"
                    >
                      <IconChevronRight
                        className={cn("size-3.5 transition-transform", open && "rotate-90")}
                      />
                      {t("expand")}
                    </PlainButton>
                  )}
                  {open && (
                    <div className="row-expand">
                      <div className="px-inset pb-3">{under}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Side scroll is the floor under the card rendering: six columns of unit names exceed the card until about 1280px. */}
          <div className="hidden overflow-x-auto overscroll-x-contain md:block">
            <table className="w-full text-sm">
              {head}
              <tbody className="divide-y divide-divider">
                {pageRows.map((row) => {
                  const href = rowHref?.(row);
                  const key = rowKey(row);
                  const under = expansion?.(row);
                  const open = Boolean(under) && (expandAll || opened.has(key));
                  return (
                    <Fragment key={key}>
                      {/* [transform:translate(0)] next to relative: WebKit computes position:relative on a table row as static (bug 240961), so the before: overlay would size against the document.
                      The transform makes a containing block in every engine. Safe because everything floating out of a row is portalled to <body>. */}
                      <tr
                        className={cn(
                          href && "relative cursor-pointer hover:bg-hover [transform:translate(0)]",
                          rowClassName?.(row),
                        )}
                      >
                        {cols.map((c) => (
                          <td
                            key={c.key}
                            className={cn(
                              TD,
                              alignCls(c.align),
                              numCls(c.align),
                              c.from && FROM_CLS[c.from],
                              c.className,
                            )}
                          >
                            {/* The link goes in the title cell only; before: stretches its hit area over the row. A cell with its own control needs relative z-10 to climb over that overlay (see budget-list-client.tsx). */}
                            {href && c === slots.title ? (
                              <Link
                                href={href}
                                scroll={rowScroll}
                                onClick={onRowClick && ((e) => onRowClick(row, e))}
                                className="before:absolute before:inset-0 hover:underline focus-visible:underline"
                              >
                                {c.cell(row)}
                              </Link>
                            ) : c === slots.title && under ? (
                              <span className="flex items-center gap-1.5">
                                <PlainButton
                                  onClick={() => toggle(key)}
                                  aria-expanded={open}
                                  className="relative z-10 -ml-1 shrink-0 rounded-control p-0.5 text-muted hover:bg-hover hover:text-foreground"
                                >
                                  <IconChevronRight
                                    className={cn(
                                      "size-3.5 transition-transform",
                                      open && "rotate-90",
                                    )}
                                  />
                                  <span className="sr-only">{t("expand")}</span>
                                </PlainButton>
                                {c.cell(row)}
                              </span>
                            ) : (
                              c.cell(row)
                            )}
                          </td>
                        ))}
                      </tr>
                      {open && (
                        <tr className="bg-surface">
                          <td colSpan={cols.length} className={cn(CELL_X, "py-0")}>
                            <div className="row-expand">
                              <div>{under}</div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!bare && (
        <Pagination
          page={controls.page}
          onPageChange={controls.setPage}
          pageSize={controls.pageSize}
          totalItems={totalItems}
        />
      )}
    </>
  );
}

/** One row on a phone: headline and figure on the first line, who/when and status on the second (see MobileSlot). */
function MobileRow<T>({
  row,
  slots,
  className,
  href,
  scroll = true,
  onClick,
  choosing,
}: {
  row: T;
  slots: MobileGroups<T>;
  className?: string;
  href?: string;
  scroll?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  /** Välj is on: the row ticks its checkbox when tapped, and opens nothing. */
  choosing: boolean;
}) {
  const cell = (c: Column<T>) => (c.mobileCell ?? c.cell)(row);
  const filled = (cols: Column<T>[]) =>
    cols.map((c) => [c, cell(c)] as const).filter(([, n]) => !isBlank(n));
  const meta = filled(slots.meta);
  const status = filled(slots.status);
  const actions = filled(slots.actions);
  const trailing = filled(slots.trailing);
  const select = choosing ? filled(slots.select) : [];
  // While choosing, a row that cannot be picked is only read.
  const link = choosing ? undefined : href;

  const title = slots.title && cell(slots.title);
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events
    <div
      className={cn(
        // min-h, not a height: a long headline may wrap.
        "flex min-h-16 items-center gap-3 px-inset py-3",
        (link || select.length > 0) && "relative cursor-pointer active:bg-surface",
        choosing && select.length === 0 && "opacity-50",
        className,
      )}
      // The whole row is the checkbox's target, so a thumb need not find the box. The box itself still works.
      onClick={
        select.length > 0
          ? (e) => {
              const box = e.currentTarget.querySelector<HTMLInputElement>("input[type=checkbox]");
              if (box && !box.contains(e.target as Node) && !(e.target as Element).closest("label"))
                box.click();
            }
          : undefined
      }
    >
      {select.map(([c, node]) => (
        <div key={c.key} className="shrink-0">
          {node}
        </div>
      ))}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          {/* The headline is the link and covers the row; actions sit above it (later stacking). */}
          <div className="min-w-0 flex-1 truncate text-sm font-medium *:truncate">
            {link ? (
              <Link
                href={link}
                scroll={scroll}
                onClick={onClick}
                className="before:absolute before:inset-0"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </div>
          {trailing.map(([c, node]) => (
            <div key={c.key} className="shrink-0 text-sm font-semibold tabular-nums">
              {node}
            </div>
          ))}
        </div>

        {(meta.length > 0 || status.length > 0) && (
          <div className="mt-1 flex items-center gap-3">
            {/* One line with ellipsis. relative so the sr-only labels are clipped here. A <div>, not <p>: a cell may render a block. */}
            {/* [&_.block]:inline: a cell drawn as a block for the table would break this line at its comma. */}
            <div className="relative min-w-0 flex-1 truncate text-xs text-muted [&_.block]:inline">
              {meta.map(([c, node], i) => (
                <span key={c.key}>
                  {i > 0 && ", "}
                  <span className="sr-only">{c.header}: </span>
                  {node}
                </span>
              ))}
            </div>
            {status.map(([c, node]) => (
              <div key={c.key} className="shrink-0">
                {node}
              </div>
            ))}
          </div>
        )}
      </div>

      {actions.length > 0 && !choosing && (
        <div className="relative flex shrink-0 items-center gap-1">
          {actions.map(([c, node]) => (
            <div key={c.key}>{node}</div>
          ))}
        </div>
      )}

      {/* A phone has no hover to show this opens; dropped where the row has actions. */}
      {link && actions.length === 0 && (
        <IconChevronRight aria-hidden className="size-4 shrink-0 text-faint" />
      )}
    </div>
  );
}

function SortableHeader({
  children,
  sortKey: key,
  controls,
  className,
}: {
  children: React.ReactNode;
  sortKey: string;
  controls: Pick<TableControlState, "sortKey" | "sortDir" | "toggleSort">;
  className?: string;
}) {
  const active = controls.sortKey === key;
  const dir = controls.sortDir === "asc" ? "ascending" : "descending";
  return (
    <th
      aria-sort={active ? dir : "none"}
      className={cn("select-none whitespace-nowrap", className)}
    >
      {/* A button, not the cell: a <th> with onClick has no tab stop or Enter. */}
      <PlainButton
        onClick={() => controls.toggleSort(key)}
        className="inline-flex cursor-pointer items-center whitespace-nowrap"
      >
        {children}
        {/* Decoration, transparent on unsorted columns to keep width; aria-sort carries the meaning. */}
        <span
          aria-hidden="true"
          className={cn("ml-1 text-[10px]", active ? "text-accent" : "text-transparent")}
        >
          {controls.sortDir === "asc" ? "▲" : "▼"}
        </span>
      </PlainButton>
    </th>
  );
}

// How far through the list, and the way to the next page. No page-size picker: nobody changed it, and it was the
// heaviest thing on the line. The arrows are plain icon buttons, no border (a bordered square read as a field), and
// they are gone when everything fits on one page.
function Pagination({
  page,
  onPageChange,
  pageSize,
  totalItems,
}: {
  page: number;
  onPageChange: (n: number) => void;
  pageSize: PageSize;
  totalItems: number;
}) {
  const t = useTranslations("common.table");
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const from = totalItems === 0 ? 0 : page * pageSize + 1;
  const to = Math.min((page + 1) * pageSize, totalItems);

  return (
    <div className="flex min-h-12 items-center justify-between gap-4 px-inset py-2">
      <p className="text-xs text-muted tabular-nums">
        {totalItems === 0 ? t("noResults") : t("showing", { from, to, total: totalItems })}
      </p>
      {totalPages > 1 && (
        <div className="flex items-center gap-0.5">
          <IconButton
            className="size-8"
            label={t("prevPage")}
            disabled={page === 0}
            onClick={() => onPageChange(page - 1)}
          >
            <IconChevronLeft className="size-4" />
          </IconButton>
          <IconButton
            className="size-8"
            label={t("nextPage")}
            disabled={page >= totalPages - 1}
            onClick={() => onPageChange(page + 1)}
          >
            <IconChevronRight className="size-4" />
          </IconButton>
        </div>
      )}
    </div>
  );
}
