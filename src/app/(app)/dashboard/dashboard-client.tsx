"use client";

import { expensesHref } from "@/app/(app)/expenses/scope";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { NewExpenseMenu } from "@/components/new-expense-menu";
import { InstallHint } from "@/components/pwa/install-hint";
import { StepNumber } from "@/components/pwa/install-steps";
import { Card, CardHeader, SURFACE } from "@/components/ui/card";
import { EmptyNote } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import {
  IconCard,
  IconChevronRight,
  IconInvoice,
  IconMail,
  IconReceipt,
  IconUsers,
} from "@/components/ui/icons";
import { ScoreNumber } from "@/components/member-score";
import { formatSEK } from "@/lib/ui/format";
import { cn } from "@/lib/ui/utils";
import type { TodoBand, TodoGroup, TodoGroupKind, TodoItem, TodoKind } from "@/lib/domain/todo";
import type { UpcomingItem, WaitingOwn } from "@/lib/data/dashboard";
import { PlainButton } from "@/components/ui/button";

/** What an item is, as the round mark that starts its row: an utlägg, a card purchase or a supplier invoice. */
const TODO_ICON: Record<TodoKind, typeof IconReceipt> = {
  fix: IconReceipt,
  draft: IconReceipt,
  cardPurchase: IconCard,
  attestExpense: IconReceipt,
  attestInvoice: IconInvoice,
  allocateInvoice: IconInvoice,
  bookInvoice: IconInvoice,
  sendInvoice: IconInvoice,
};

/**
 * The colour of what an item waits for, on its mark and its verb: the colour its status wears in the lists (STATUS_TONE,
 * INVOICE_STATUS_TONE), so a glance down the card says where each thing is stuck the same way the lists do. The mark's
 * icon says what it is (utlägg, card purchase, faktura). Purple is attest, blue is to kontera, the accent is to send,
 * red came back to you, grey is still yours to start. A card purchase wears the card's own colour (PAYMENT_CLASSES).
 */
const TODO_TONE: Record<TodoKind, { mark: string; verb: string }> = {
  fix: { mark: "bg-danger-soft text-danger", verb: "text-danger" }, // CHANGES_REQUESTED
  draft: { mark: "bg-surface text-muted", verb: "text-foreground" }, // DRAFT
  cardPurchase: { mark: "bg-pay-card-soft text-pay-card", verb: "text-pay-card" },
  attestExpense: { mark: "bg-purple-soft text-purple", verb: "text-purple" }, // PENDING_APPROVAL
  attestInvoice: { mark: "bg-purple-soft text-purple", verb: "text-purple" },
  allocateInvoice: { mark: "bg-surface text-muted", verb: "text-foreground" }, // ASSIGNED
  bookInvoice: { mark: "bg-blue-soft text-blue", verb: "text-blue" }, // APPROVED
  sendInvoice: { mark: "bg-accent-soft text-accent", verb: "text-accent" }, // BOOKED
};

/** Every list on the page: rows divided by a rule, with one under the card's header. */
const LIST = "mt-3 divide-y divide-divider border-t border-divider";

const TODO_HREF: Record<TodoKind, (id: string) => string> = {
  fix: (id) => `/expenses/${id}`,
  draft: (id) => `/expenses/${id}`,
  cardPurchase: (id) => `/expenses/new?txn=${id}`,
  attestExpense: (id) => `/expenses/${id}`,
  attestInvoice: (id) => `/invoices/${id}`,
  allocateInvoice: (id) => `/invoices/${id}/allocate`,
  bookInvoice: (id) => `/invoices/${id}/book`,
  sendInvoice: (id) => `/invoices/${id}`,
};

/**
 * A queue's mark, as a row's (TODO_ICON, TODO_TONE): the icon says what is waiting, the colour the stage it waits in.
 * Utlägg to kontera are blue and to bokföra the accent, as their statuses. A card purchase wears the card's colour.
 * Red for invoices past their due date, the one queue where waiting costs money. The rest are not a stage, so grey.
 */
const GROUP_MARK: Record<TodoGroupKind, { icon: typeof IconReceipt; mark: string; count: string }> =
  {
    sortInbox: { icon: IconMail, mark: "bg-surface text-muted", count: "text-muted" },
    bookExpenses: { icon: IconReceipt, mark: "bg-blue-soft text-blue", count: "text-muted" }, // APPROVED
    exportExpenses: { icon: IconReceipt, mark: "bg-accent-soft text-accent", count: "text-muted" }, // BOOKED
    cardless: { icon: IconCard, mark: "bg-pay-card-soft text-pay-card", count: "text-muted" },
    overdueElsewhere: {
      icon: IconInvoice,
      mark: "bg-danger-soft text-danger",
      count: "text-danger",
    },
    membersBehind: { icon: IconUsers, mark: "bg-surface text-muted", count: "text-muted" },
  };

const GROUP_HREF: Record<TodoGroupKind, string> = {
  sortInbox: "/inbox",
  bookExpenses: expensesHref("all", "book"),
  exportExpenses: expensesHref("all", "export"),
  cardless: "/bank",
  overdueElsewhere: "/invoices",
  membersBehind: "/dashboard/leaderboard?view=all",
};

const CALENDAR_HREF: Record<UpcomingItem["kind"], (id: string) => string> = {
  invoice: (id) => `/invoices/${id}`,
  stockEvent: (id) => `/stock/alcohol/events/${id}`,
};

/** Rows of Kommande shown before "Visa fler". Late ones are always shown in full. */
const UPCOMING_SHOWN = 5;

const WAITING_SHOWN = 6;

const CALENDAR_SHOWN = 6;

// Two full rows of the card's three columns.
const BUDGET_SHOWN = 6;
/** The widest a budget bar's scale gets, in % of the budget. Spending past it is drawn at it. */
const BUDGET_SCALE_MAX = 200;

/** Due this soon and the due label turns amber. */
const DUE_SOON_DAYS = 3;

const LINK = "inline-flex items-center gap-0.5 text-sm font-medium link";

export interface BudgetFlags {
  budgetId: string | null;
  scope: "all" | "own";
  ownCount: number;
  elapsed: number;
  units: { name: string | null; pace: "OVER" | "AHEAD" | "ON_TRACK"; used: number }[];
}

export function DashboardClient({
  firstName,
  payoutMissing,
  bands,
  groups,
  waiting,
  calendar,
  budget,
  fresh,
  score,
}: {
  firstName: string;
  payoutMissing: boolean;
  bands: { band: TodoBand; items: TodoItem[] }[];
  groups: TodoGroup[];
  waiting: WaitingOwn[];
  calendar: UpcomingItem[];
  budget: BudgetFlags | null;
  fresh: boolean;
  score: number | null;
}) {
  const t = useTranslations("dashboard");
  const empty = bands.length === 0 && groups.length === 0;
  const side = waiting.length > 0 || calendar.length > 0;

  return (
    // Översikt has tabs (Att göra, Topplista), so the band carries the title and the page header draws none. The
    // greeting and Nytt utlägg are the page's own first line instead.
    <PageShell title={t("greeting", { name: firstName })} width="content">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* The score beside the greeting: it is about the reader, not about any one list. */}
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">
              {t("greeting", { name: firstName })}
            </h2>
            {/* Not before there is one: a lone "Ny" by the greeting read as a label on the page. */}
            {score !== null && (
              <Link href="/profile" title={t("todo.scoreTitle")} className="inline-flex">
                <ScoreNumber value={score} />
              </Link>
            )}
          </div>
          <NewExpenseMenu size="sm" phoneIcon />
        </div>
        <InstallHint />
        {payoutMissing && (
          <Link href="/profile#utbetalning" className="hover:underline">
            <Notice>{t("payoutMissing")}</Notice>
          </Link>
        )}
        {groups.length > 0 && <QueueTiles groups={groups} />}
        {/* `minmax(0,1fr)` below lg, not the implicit `auto` track: that is never narrower than a card's min-content,
            and a truncated title's min-content is the whole title, so one long to-do pushed the page off a phone. */}
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-3">
          {/* Left, what waits on the reader: a card per band, most urgent first. Right, the reader's own utlägg with
              others and the calendar, each its own card. The shared queues are the strip of tiles above both. The budget is under both, the full width, so neither
              column runs on past the other. On a phone it all stacks in that order. */}
          <div
            id="att-gora"
            data-tour="todo"
            className={cn(
              "grid scroll-mt-24 grid-cols-[minmax(0,1fr)] items-start gap-6",
              // The whole width when the right column has nothing: else the bands sat beside an empty third.
              side ? "lg:col-span-2" : "lg:col-span-3",
            )}
          >
            {fresh && empty ? <FirstRun /> : <TodoBands bands={bands} />}
          </div>
          {side && (
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6">
              {waiting.length > 0 && <WaitingCard rows={waiting} />}
              {calendar.length > 0 && <CalendarCard items={calendar} />}
            </div>
          )}
          {budget && (
            <div className="lg:col-span-3">
              <BudgetCard budget={budget} />
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}

/** The reader's own items, one card per band. One card saying so when nothing waits on them. */
function TodoBands({ bands }: { bands: { band: TodoBand; items: TodoItem[] }[] }) {
  const t = useTranslations("dashboard.todo");
  const [allUpcoming, setAllUpcoming] = useState(false);

  if (bands.length === 0) {
    return (
      <Card>
        <CardHeader title={t("title")} />
        <EmptyNote>{t("empty")}</EmptyNote>
      </Card>
    );
  }
  return bands.map(({ band, items }) => {
    const shown = band === "upcoming" && !allUpcoming ? items.slice(0, UPCOMING_SHOWN) : items;
    const more = items.length - shown.length;
    return (
      <Card key={band} className="overflow-hidden">
        <BandHeader title={t(`band.${band}`)} count={items.length} alert={band === "late"} />
        <ul className={LIST}>
          {shown.map((i) => (
            <li key={`${i.kind}-${i.id}`}>
              <TodoRow item={i} />
            </li>
          ))}
          {more > 0 && (
            <li className="px-inset py-2.5">
              <PlainButton type="button" onClick={() => setAllUpcoming(true)} className={LINK}>
                {t("showMore", { count: more })}
              </PlainButton>
            </li>
          )}
        </ul>
      </Card>
    );
  });
}

/**
 * The work shared with others, a tile per kind with its count: what the reader takes from a queue rather than owns.
 * A strip across the page above the columns, the tiles side by side and filling the width (two to a row on a phone,
 * all in one row on a wide screen). Each tile is its own surface, not a `Card`: a page's cards run to the screen's
 * edges on a phone, and these sit in a grid.
 */
function QueueTiles({ groups }: { groups: TodoGroup[] }) {
  const t = useTranslations("dashboard.todo");
  return (
    <section aria-labelledby="koer" className="flex flex-col gap-3">
      <h2 id="koer" className="text-base font-semibold">
        {t("band.groups")}
      </h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]">
        {groups.map((g) => (
          <li key={g.kind} className="flex">
            <Link
              href={GROUP_HREF[g.kind]}
              className={cn(
                SURFACE,
                "flex w-full flex-col gap-3 p-4 transition-colors hover:bg-hover",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <QueueMark kind={g.kind} />
                <span
                  className={cn(
                    "text-2xl font-semibold tabular-nums",
                    GROUP_MARK[g.kind].count === "text-danger" && "text-danger",
                  )}
                >
                  {g.count}
                </span>
              </span>
              <span className="text-sm leading-snug">
                {t(`group.${g.kind}`, { count: g.count })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A band's card header: its name (red for what is late) and how many it holds. CardHeader's spacing. */
function BandHeader({
  title,
  count,
  alert = false,
}: {
  title: string;
  count?: number;
  alert?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-inset pt-4 pb-1">
      <h2 className={cn("text-base font-semibold", alert && "text-danger")}>{title}</h2>
      {count !== undefined && <span className="text-sm text-muted tabular-nums">{count}</span>}
    </div>
  );
}

function TodoRow({ item: i }: { item: TodoItem }) {
  const t = useTranslations("dashboard.todo");
  const Icon = TODO_ICON[i.kind];
  const context = t(`context.${i.kind}`, { who: i.who ?? "-" });
  return (
    <Row href={TODO_HREF[i.kind](i.id)}>
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full",
          TODO_TONE[i.kind].mark,
        )}
      >
        <Icon className="size-4" />
      </span>
      {/* What it is on top, what to do with it under: the action first, so the column reads as a list of verbs. */}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{i.title || t("untitled")}</span>
        <span className="block truncate text-xs text-muted">
          <span className={cn("font-medium", TODO_TONE[i.kind].verb)}>{t(`tag.${i.kind}`)}</span> -{" "}
          {context}
        </span>
      </span>
      {/* The amount over when it is due, right-aligned in a column of its own so both line up down the card. Muted
          when late, where the card's red title already says so. Amber when due soon. */}
      <span className="w-24 shrink-0 text-right">
        {i.amount != null && (
          <span className="block text-sm tabular-nums">{formatSEK(i.amount)}</span>
        )}
        <span
          className={cn(
            "block text-xs tabular-nums",
            i.inDays >= 0 && i.inDays <= DUE_SOON_DAYS ? "text-warning" : "text-muted",
          )}
        >
          {i.inDays < 0
            ? t("due.late", { count: -i.inDays })
            : i.inDays === 0
              ? t("due.today")
              : t("due.in", { count: i.inDays })}
        </span>
      </span>
    </Row>
  );
}

function WaitingCard({ rows }: { rows: WaitingOwn[] }) {
  const t = useTranslations("dashboard.waiting");
  const shown = rows.slice(0, WAITING_SHOWN);
  const more = rows.length - shown.length;

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t("title")}
        action={
          <Link href="/expenses" className={LINK}>
            {t("all")}
            <IconChevronRight className="size-4" />
          </Link>
        }
      />
      {rows.length === 0 ? (
        <EmptyNote>{t("empty")}</EmptyNote>
      ) : (
        <ul className={LIST}>
          {shown.map((e) => (
            <li key={e.id}>
              <Row href={`/expenses/${e.id}`}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{e.title || t("untitled")}</span>
                  <span className="block text-xs text-muted">{t(e.status)}</span>
                </span>
                <span className={cn("shrink-0 text-xs", e.stuck ? "text-danger" : "text-muted")}>
                  {t("days", { count: e.days })}
                </span>
              </Row>
            </li>
          ))}
          {more > 0 && (
            <li className="px-inset py-2.5">
              <Link href="/expenses" className={LINK}>
                {t("more", { count: more })}
              </Link>
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

function CalendarCard({ items }: { items: UpcomingItem[] }) {
  const t = useTranslations("dashboard.calendar");
  const [all, setAll] = useState(false);
  const locale = useLocale();
  // Read them as UTC so no time zone moves them.
  const [day, month] = useMemo(
    () => [
      new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: "UTC" }),
      new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }),
    ],
    [locale],
  );
  const shown = all ? items : items.slice(0, CALENDAR_SHOWN);
  const more = items.length - shown.length;

  return (
    <Card id="kalender" className="scroll-mt-24 overflow-hidden">
      <CardHeader title={t("title")} />
      <ul className={LIST}>
        {shown.map((i) => {
          const date = new Date(`${i.date}T00:00:00Z`);
          return (
            <li key={`${i.kind}-${i.id}`}>
              <Row href={CALENDAR_HREF[i.kind](i.id)}>
                <span className="flex w-10 shrink-0 flex-col items-center rounded-control border border-border py-0.5 leading-tight">
                  <span className="text-[10px] uppercase text-muted">{month.format(date)}</span>
                  <span className="text-sm font-semibold tabular-nums">{day.format(date)}</span>
                </span>
                <span className="min-w-0 flex-1">
                  {t.rich(i.kind, {
                    title: i.title || t("untitled"),
                    b: (c) => <span className="font-medium">{c}</span>,
                  })}
                </span>
              </Row>
            </li>
          );
        })}
        {more > 0 && (
          <li className="px-inset py-2.5">
            <PlainButton type="button" onClick={() => setAll(true)} className={LINK}>
              {t("more", { count: more })}
            </PlainButton>
          </li>
        )}
      </ul>
    </Card>
  );
}

function BudgetCard({ budget }: { budget: BudgetFlags }) {
  const t = useTranslations("dashboard.budget");
  const href = budget.budgetId ? `/budget/${budget.budgetId}` : "/budget";
  const shown = budget.units.slice(0, BUDGET_SHOWN);
  const more = budget.units.length - shown.length;
  const fine = budget.units.every((u) => u.pace === "ON_TRACK");
  // One scale for every bar, wide enough for the largest overspend shown (up to double the budget), so the units can be
  // compared. With nobody over, the budget is the full width.
  const scale = Math.min(BUDGET_SCALE_MAX, Math.max(100, ...shown.map((u) => u.used)));

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title={t("title")}
        subtitle={budget.budgetId ? t("elapsed", { elapsed: budget.elapsed }) : undefined}
        action={
          // On the title's line, not centred between it and the subtitle.
          <Link href={href} className={cn(LINK, "mt-0.5 self-start")}>
            {t("open")}
            <IconChevronRight className="size-4" />
          </Link>
        }
      />
      {!budget.budgetId ? (
        <EmptyNote>{t("noBudget")}</EmptyNote>
      ) : budget.units.length === 0 ? (
        <EmptyNote>
          {budget.scope === "all" ? t("allFine") : t("ownFine", { count: budget.ownCount })}
        </EmptyNote>
      ) : (
        // Side by side across the page's width: a unit is a name and a bar, too little for a whole row each.
        <ul className="mt-3 grid border-t border-divider py-1 sm:grid-cols-2 lg:grid-cols-3">
          {fine && (
            <li className="col-span-full px-inset py-2.5 text-sm text-muted">
              {budget.scope === "all" ? t("allFine") : t("ownFine", { count: budget.ownCount })}
            </li>
          )}
          {shown.map((u) => {
            const unit = u.name ?? t("noUnit");
            const sentence =
              u.pace === "OVER"
                ? t("over", { unit })
                : t(u.pace === "AHEAD" ? "ahead" : "onTrack", {
                    unit,
                    used: u.used,
                    elapsed: budget.elapsed,
                  });
            return (
              <li key={unit}>
                <Link
                  href={href}
                  title={sentence}
                  className="block px-inset py-2 text-sm transition-colors hover:bg-hover"
                >
                  <span className="sr-only">{sentence}</span>
                  <span aria-hidden className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate">{unit}</span>
                    <span
                      className={cn(
                        "shrink-0 text-xs tabular-nums",
                        u.pace === "OVER"
                          ? "text-danger"
                          : u.pace === "AHEAD"
                            ? "text-warning"
                            : "text-muted",
                      )}
                    >
                      {t("used", { used: u.used })}
                    </span>
                  </span>
                  {/* The grey track is the year's budget and ends where it does. What was used fills it in ink, amber
                      when ahead of the year. Spending past the budget runs on beyond the track in red, to scale. */}
                  <span aria-hidden className="relative mt-1.5 block h-1.5">
                    <span
                      style={{ width: `${(100 / scale) * 100}%` }}
                      className="absolute inset-y-0 left-0 rounded-full bg-surface"
                    />
                    <span
                      style={{ width: `${(Math.min(u.used, 100) / scale) * 100}%` }}
                      className={cn(
                        "absolute inset-y-0 left-0 rounded-full",
                        u.pace === "AHEAD" ? "bg-warning" : "bg-foreground/35",
                      )}
                    />
                    {u.used > 100 && (
                      <span
                        style={{
                          left: `${(100 / scale) * 100}%`,
                          width: `${((Math.min(u.used, scale) - 100) / scale) * 100}%`,
                        }}
                        className="absolute inset-y-0 rounded-r-full bg-danger"
                      />
                    )}
                    <span
                      style={{ left: `${(budget.elapsed / scale) * 100}%` }}
                      className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground"
                    />
                  </span>
                </Link>
              </li>
            );
          })}
          {more > 0 && (
            // A count, not a second link to the budget: the header has that one.
            <li className="col-span-full border-t border-divider px-inset py-2.5 text-sm text-muted">
              {t("more", { count: more })}
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

/** The round mark a queue's row starts with, the slot an item's mark has in the bands. */
function QueueMark({ kind }: { kind: TodoGroupKind }) {
  const { icon: Icon, mark } = GROUP_MARK[kind];
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", mark)}>
      <Icon className="size-4" />
    </span>
  );
}

function Row({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 px-inset py-2.5 text-sm transition-colors hover:bg-hover"
    >
      {children}
      <IconChevronRight className="size-4 shrink-0 text-muted" />
    </Link>
  );
}

function FirstRun() {
  const t = useTranslations("dashboard.firstRun");
  const steps = [1, 2, 3, 4] as const;

  return (
    <Card>
      <div className="px-inset py-8">
        <h2 className="text-xl font-semibold">{t("title")}</h2>
        <p className="mt-2 max-w-prose text-[15px] text-muted">{t("lead")}</p>

        <ol className="mt-8 grid gap-6 sm:grid-cols-2">
          {steps.map((n) => (
            <li key={n} className="flex gap-4">
              <StepNumber n={n} size="md" />
              <div className="min-w-0">
                <p className="font-medium">{t(`step${n}Title`)}</p>
                <p className="mt-1 text-sm text-muted">{t(`step${n}Body`)}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-8">
          <NewExpenseMenu label={t("cta")} />
        </div>
      </div>
    </Card>
  );
}
