"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { Menu, MenuItem, MenuLabel, MenuNote, MenuSeparator } from "@/components/ui/menu";
import { useRole } from "@/components/shell/role-context";
import { useConfirm } from "@/components/confirm-dialog";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { PageShell } from "@/components/page-shell";
import { IconCompare, IconDots, IconPlus, IconUpload } from "@/components/ui/icons";
import { Tag } from "@/components/ui/status-pill";
import { Amount } from "@/components/ui/amount";
import { EmptyNote } from "@/components/ui/empty-state";
import { LABEL } from "@/components/record-card";
import { isAdmin } from "@/lib/domain/permissions";
import { oreToSEK } from "@/lib/domain/money";
import { useProgressRouter } from "@/components/shell/route-progress";
import { useFormat } from "@/lib/ui/use-format";
import type { BudgetSummary } from "@/lib/data/budget";
import type { Totals } from "@/lib/budget/compare";
import { budgetInForce } from "@/lib/budget";
import { PlainButton } from "@/components/ui/button";
import { DateInput } from "@/components/ui/field";
import { isCompleteDate } from "@/lib/domain/date";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchInput } from "@/components/ui/search-input";
import { foldForSearch } from "@/lib/domain/search";

// A year's budgets are versions of one plan: the first adopted, a VTM's revision, a draft not yet decided. So the list
// is the year's sequence. The budget in force on top with its figures, the others under it newest first, each set
// against the one it followed. Budgets arrive from the page's Server Component and writes refresh through `useMutation`.
export function BudgetListClient({
  budgets,
  year,
  totals,
}: {
  /** Every budget, for comparing and copying across years. The table shows only `year`'s. */
  budgets: BudgetSummary[];
  /** The header's räkenskapsår as a calendar year. Null before any year is synced (all listed). */
  year: number | null;
  /** Intäkter, kostnader and resultat in öre, for the budgets on show (snapshotTotals). */
  totals: Record<string, Totals>;
}) {
  const router = useProgressRouter();
  const t = useTranslations("budget.list");
  const { user } = useRole();
  const confirm = useConfirm();
  const admin = isAdmin(user.capabilities);

  const { pending, mutate } = useMutation();
  const notify = useNotify();
  const fileRef = useRef<HTMLInputElement>(null);
  // Ticked to be compared, any of them against any other. The compare view takes more from its own picker, across years.
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  // A new budget is for the year being looked at.
  const thisYear = year ?? new Date().getFullYear();
  const shown = year == null ? budgets : budgets.filter((b) => b.year === year);

  // The day the möte adopted it, edited here rather than on the budget's page. Emptying it means
  // "never adopted". The year follows the date. Admin only, on an unlocked budget (the PATCH's
  // own gate).
  async function saveAdoptedAt(b: BudgetSummary, value: string) {
    const data = await mutate(`/api/budgets/${b.id}`, {
      method: "PATCH",
      body: value ? { adoptedAt: value, year: Number(value.slice(0, 4)) } : { adoptedAt: null },
      error: t("adoptedSaveFailed"),
      key: `adopted-${b.id}`,
    });
    return data !== null;
  }

  // Creating asks nothing: name and year are editable on the budget's own page. `key` names
  // the control that asked, so only that one spins (they share one busy scope).
  async function create(
    body: { year: number; name?: string; copyFromId?: string },
    success: string,
    key = "create",
  ) {
    const data = await mutate<{ id: string }>("/api/budgets", {
      key,
      body,
      error: t("createFailed"),
      success,
    });
    if (data?.id) router.push(`/budget/${data.id}`);
  }

  const createEmpty = () => create({ year: thisYear }, t("created"));

  // A plain copy: the source's year, a derived name, no tie back to the source.
  const copyBudget = (b: BudgetSummary, key?: string) =>
    create(
      { year: b.year, name: t("copyOf", { name: b.name }), copyFromId: b.id },
      t("copied"),
      key,
    );

  // Imports a past budget from the interchange CSV (lib/domain/budget-csv.ts). Asks nothing:
  // the year is the header's (the route holds to it) and the name is the file's.
  async function importCsv(file: File) {
    const base = file.name.replace(/\.[^.]+$/, "");
    const year = thisYear;
    const data = await mutate<{
      budgetId: string;
      sheets: number;
      accounts: number;
      lines: number;
      unmatchedCostCenters: string[];
      problems: { line: number; message: string }[];
    }>(`/api/budgets/import?year=${year}&name=${encodeURIComponent(base)}`, {
      key: "import",
      body: file,
      contentType: "text/csv",
      error: t("importFailed"),
    });
    if (fileRef.current) fileRef.current.value = "";
    if (!data) return;

    notify.success(
      t("imported", { sheets: data.sheets, accounts: data.accounts, lines: data.lines }),
    );
    // Neither stops the import but neither may pass silently: a sheet with no cost centre is
    // left out of the Utfall comparison (lib/ledger/comparison.ts), and a dropped row is
    // missing from the budget.
    if (data.unmatchedCostCenters.length > 0) {
      notify.info(
        t("importUnmatched", {
          count: data.unmatchedCostCenters.length,
          codes: data.unmatchedCostCenters.join(", "),
        }),
      );
    }
    if (data.problems.length > 0) {
      notify.info(
        t("importProblems", {
          count: data.problems.length,
          first: `${data.problems[0].line}: ${data.problems[0].message}`,
        }),
      );
    }
    router.push(`/budget/${data.budgetId}`);
  }

  async function deleteBudget(b: BudgetSummary) {
    const ok = await confirm({
      title: t("deleteTitle", { year: b.year, name: b.name }),
      message: t("deleteMessage"),
      confirmLabel: t("delete"),
      tone: "danger",
    });
    if (!ok) return;
    await mutate(`/api/budgets/${b.id}`, {
      key: b.id,
      method: "DELETE",
      success: t("deleted"),
      error: t("deleteFailed"),
    });
    setPicked((p) => p.filter((id) => id !== b.id));
  }

  // Ny budget's choices, in the toolbar's menu and the phone's floating +.
  const newItems = (
    <>
      <MenuItem onClick={createEmpty}>{t("newEmpty", { year: String(thisYear) })}</MenuItem>
      {budgets.length > 0 && (
        <>
          <MenuSeparator />
          <MenuLabel>{t("copyExisting")}</MenuLabel>
          {budgets.map((b) => (
            <MenuItem key={b.id} onClick={() => copyBudget(b)}>
              <span className="tabular-nums text-muted">{b.year}</span>
              <span className="truncate">{b.name}</span>
            </MenuItem>
          ))}
          <MenuNote>{t("basedOnHint")}</MenuNote>
        </>
      )}
      <MenuSeparator />
      <MenuItem onClick={() => fileRef.current?.click()}>
        <IconUpload className="size-4" />
        {t("importCsv")}
      </MenuItem>
      <MenuNote>{t("importHint")}</MenuNote>
    </>
  );

  // Each year on show as its sequence (yearSequence). Only before a räkenskapsår is synced are there several years.
  const years = [...new Set(shown.map((b) => b.year))].sort((a, b) => b - a);
  const sequences = years.map((y) => yearSequence(shown.filter((b) => b.year === y)));
  const inForceNow = sequences[0]?.inForce;

  const menuFor = (b: BudgetSummary) =>
    admin ? (
      // `relative z-10`: above the card's link overlay, as every control on it is. `-my-1.5`: a 32px button on the
      // name's 20px line.
      <span className="relative z-10 -my-1.5 shrink-0">
        <Menu
          label={t("actionsMenu")}
          iconOnly
          variant="ghost"
          size="sm"
          icon={<IconDots className="size-4" />}
          loading={pending === b.id || pending === `copy-${b.id}`}
        >
          <MenuItem onClick={() => copyBudget(b, `copy-${b.id}`)}>{t("copy")}</MenuItem>
          <MenuItem onClick={() => deleteBudget(b)} disabled={b.lockedAt !== null}>
            {t("deleteBudget")}
          </MenuItem>
        </Menu>
      </span>
    ) : null;

  // The day the möte adopted it, as text. An admin changes it in place on an unlocked budget (AdoptedDate).
  const adopted = (b: BudgetSummary) => (
    <AdoptedDate
      value={b.adoptedAt}
      editable={admin && !b.lockedAt}
      label={t("changeAdoptedAt", { year: b.year, name: b.name })}
      onSave={(value) => saveAdoptedAt(b, value)}
    />
  );

  const tags = (b: BudgetSummary) => (
    <>
      {b.lockedAt && (
        <Tag tone="purple" size="sm">
          {t("locked")}
        </Tag>
      )}
      {!b.adoptedAt && (
        <Tag tone="neutral" size="sm">
          {t("draft")}
        </Tag>
      )}
    </>
  );

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  // `relative z-10`: above the card's link overlay, so ticking does not open the budget.
  const pick = (b: BudgetSummary) => (
    <Checkbox
      className="relative z-10"
      checked={picked.includes(b.id)}
      onChange={() => toggle(b.id)}
      label={t("compareAria", { year: b.year, name: b.name })}
    />
  );

  const titleLink = (b: BudgetSummary) => (
    // The whole card or row opens the budget: the link's overlay covers it, the controls stand above it.
    <Link
      href={`/budget/${b.id}`}
      className="truncate before:absolute before:inset-0 hover:underline"
    >
      {b.name}
    </Link>
  );

  // The checkbox on the name's line, the adopted date under the name: every card starts the same way.
  const identity = (b: BudgetSummary, lead: boolean) => (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
      {pick(b)}
      <p
        className={`flex min-w-0 items-center gap-2 font-semibold ${lead ? "text-base" : "text-sm"}`}
      >
        {titleLink(b)}
        {tags(b)}
      </p>
      <div className="col-start-2 min-w-0">{adopted(b)}</div>
    </div>
  );

  // A budget as a small card: who it is, and its resultat at the foot. The other versions and the search's hits.
  const versionCard = (b: BudgetSummary) => {
    const figures = totals[b.id];
    return (
      <li key={b.id} className="min-w-0">
        <Card className="relative flex h-full flex-col gap-4 px-inset py-4 transition-colors hover:bg-surface/40">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">{identity(b, false)}</div>
            {menuFor(b)}
          </div>
          {/* Under the name, past the checkbox, and at the foot of the card whatever the name's length. */}
          {figures && (
            <dl className="mt-auto pl-7">
              <Figure label={t("result")} ore={figures.result} />
            </dl>
          )}
        </Card>
      </li>
    );
  };

  // A search looks through every year's budgets, by name or year: the header's year has only two or three.
  const q = foldForSearch(query.trim());
  const hits = q
    ? budgets.filter((b) => foldForSearch(b.name).includes(q) || String(b.year).includes(q))
    : null;

  return (
    <PageShell
      title={t("title")}
      // A centred column, so the cards and the toolbar's buttons end together rather than at the screen's edge.
      width="content"
    >
      {/* The list's toolbar, as on the other lists: the search at the start, comparing and Ny budget at the end. Under a
      section's tabs the page header has no room for them. */}
      <div className="flex items-center gap-2">
        <SearchInput
          className="min-w-0 flex-1 sm:w-72 sm:flex-none"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchPlaceholder")}
        />
        <div className="ml-auto shrink-0">
          <div className="flex items-center gap-2">
            <span className="flex" data-tour="budget-compare">
              {/* With some ticked, those. With none, the compare view opens on the budget in force, and more are added there. */}
              <ButtonLink
                variant="secondary"
                size="sm"
                href={
                  picked.length > 0
                    ? `/budget/compare?b=${picked.join(",")}`
                    : inForceNow
                      ? `/budget/compare?b=${inForceNow.id}`
                      : "/budget/compare"
                }
                phoneIcon={picked.length >= 2 ? undefined : t("compare")}
                aria-label={
                  picked.length >= 2 ? t("compareCount", { count: picked.length }) : undefined
                }
              >
                <IconCompare className="size-4" />
                {picked.length >= 2 && <span className="tabular-nums">{picked.length}</span>}
              </ButtonLink>
            </span>
            {admin && (
              <span className="flex" data-tour="budget-new">
                <Menu
                  label={t("new")}
                  icon={<IconPlus className="size-4" />}
                  phoneIcon
                  compact
                  loading={pending === "create" || pending === "import"}
                >
                  {newItems}
                </Menu>
              </span>
            )}
          </div>
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) importCsv(f);
        }}
      />

      {hits && (
        <div>
          <h2 className={`${LABEL} mb-2`}>{t("searchResults", { count: hits.length })}</h2>
          {hits.length > 0 ? (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{hits.map(versionCard)}</ul>
          ) : (
            <Card>
              <EmptyNote>{t("emptyNoMatch")}</EmptyNote>
            </Card>
          )}
        </div>
      )}

      {!hits && sequences.length === 0 && (
        <Card>
          <EmptyNote size="page">
            {budgets.length === 0 ? t("emptyNone") : t("emptyYear", { year: String(thisYear) })}
          </EmptyNote>
        </Card>
      )}

      {!hits &&
        sequences.map(({ year: y, inForce, others }) => {
          const head = inForce && totals[inForce.id];
          return (
            <section key={y} className="space-y-4" aria-label={String(y)}>
              {sequences.length > 1 && (
                <h2 className="text-base font-semibold tabular-nums">{y}</h2>
              )}

              {inForce && (
                <div className="@container">
                  {/* Which budget the ledger is compared against, said once above it rather than as a tag on it. */}
                  <h2 className={`${LABEL} mb-2`} title={t("activeHint", { year: y })}>
                    {t("current")}
                  </h2>
                  {/* With room, one row: who it is, the three figures, the menu last. Without, the menu stays on the name's
                  line and the figures take a line of their own under it. */}
                  <Card className="relative transition-colors hover:bg-surface/40">
                    <div className="flex flex-wrap items-start gap-x-2 gap-y-4 px-inset py-4 @4xl:gap-x-10">
                      <div className="min-w-0 flex-1">{identity(inForce, true)}</div>
                      {head && (
                        <dl className="order-last flex basis-full flex-col gap-y-1.5 pl-7 sm:flex-row sm:flex-wrap sm:gap-x-10 @4xl:order-none @4xl:basis-auto @4xl:pl-0">
                          <Figure label={t("income")} ore={head.income} />
                          <Figure label={t("cost")} ore={head.cost} />
                          <Figure label={t("result")} ore={head.result} />
                        </dl>
                      )}
                      {menuFor(inForce)}
                    </div>
                  </Card>
                </div>
              )}

              {others.length > 0 && (
                <div>
                  <h2 className={`${LABEL} mb-2`}>{t("otherVersions")}</h2>
                  {/* A card each, side by side: the versions are looked over, not read down. */}
                  <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {others.map(versionCard)}
                  </ul>
                </div>
              )}
            </section>
          );
        })}
    </PageShell>
  );
}

/** One headline figure: its label above it, or on a phone at the start of its line with the figure at the end. */
function Figure({ label, ore }: { label: string; ore: number }) {
  return (
    <div className="min-w-0 max-sm:flex max-sm:items-baseline max-sm:justify-between max-sm:gap-4">
      <dt className={LABEL}>{label}</dt>
      <dd className="font-medium tabular-nums">
        <Amount value={oreToSEK(ore)} size="md" />
      </dd>
    </div>
  );
}

/**
 * The adopted date as text, "Antagen 10 okt. 2026" or "Inte antagen". Where it may be changed the text is a button that
 * becomes the date field. A whole date saves at once, an emptied field saves "not adopted", Escape leaves it as it was.
 */
function AdoptedDate({
  value,
  editable,
  label,
  onSave,
}: {
  value: string | null;
  editable: boolean;
  label: string;
  onSave: (value: string) => Promise<boolean>;
}) {
  const t = useTranslations("budget.list");
  const { date } = useFormat();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const text = value ? t("adoptedOn", { date: date(value) }) : t("adoptedPlaceholder");

  if (!editable) return <span className="text-sm text-muted">{text}</span>;
  if (!editing) {
    return (
      <PlainButton
        className="relative z-10 text-sm text-muted underline-offset-2 hover:text-foreground hover:underline"
        aria-label={label}
        onClick={() => {
          setDraft(value ?? "");
          setEditing(true);
        }}
      >
        {text}
      </PlainButton>
    );
  }
  const save = async (next: string) => {
    if (next !== (value ?? "")) await onSave(next);
    setEditing(false);
  };
  return (
    <span className="relative z-10 inline-flex w-40">
      <DateInput
        size="sm"
        width="full"
        autoFocus
        value={draft}
        aria-label={label}
        onChange={(e) => {
          setDraft(e.target.value);
          if (isCompleteDate(e.target.value)) void save(e.target.value);
        }}
        onBlur={() => (draft === "" ? void save("") : setEditing(false))}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
        }}
      />
    </span>
  );
}

/**
 * One year's budgets as a sequence: the one in force (budgetInForce), then the others, adopted ones newest first and
 * drafts last. `budgets` is in the section's order (adopted date, then created, drafts last; lib/data/budget.ts).
 */
function yearSequence(budgets: BudgetSummary[]) {
  const inForce = budgetInForce(budgets);
  const adopted = budgets.filter((b) => b.adoptedAt && b !== inForce);
  const drafts = budgets.filter((b) => !b.adoptedAt);
  return { year: budgets[0].year, inForce, others: [...adopted.reverse(), ...drafts] };
}
