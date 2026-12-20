"use client";

// The events as a month calendar: each night in its day, linking into its sheet. On a phone a day is too narrow for a
// name, so the grid marks the nights with dots and the month's nights are listed under it. A search lists every match
// instead, as rows under their month. There is no status: an event is never closed, and the log cannot say whether a
// night is done.
import { useStock } from "@/components/stock/stock-context";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyNote } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { IconChevronLeft, IconChevronRight, IconPlus } from "@/components/ui/icons";
import { SearchInput } from "@/components/ui/search-input";
import type { StockEventDto } from "@/lib/data/stock";
import { today } from "@/lib/domain/date";
import { formatOreKr } from "@/lib/ui/format";
import { usePhone } from "@/lib/ui/media";
import { cn } from "@/lib/ui/utils";
import { EventDialog } from "./event-dialog";
import { foldForSearch } from "@/lib/domain/search";

/** Noon, so no time zone can move a stored day onto its neighbour. */
const dayOf = (iso: string) => new Date(`${iso}T12:00:00`);

/** A day as the ISO string events are stored by, from local parts (never toISOString, which is UTC). */
const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The month `n` months from "YYYY-MM", as "YYYY-MM". */
const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1, 12);
  return isoOf(d).slice(0, 7);
};

/** The weeks shown for a month: Monday to Sunday, from the week its first day falls in to the week of its last. */
function weeksOf(month: string): Date[][] {
  const [y, m] = month.split("-").map(Number);
  // getDay is 0 for Sunday: how many days of the first week belong to the month before.
  const lead = (new Date(y, m - 1, 1, 12).getDay() + 6) % 7;
  const days = new Date(y, m, 0, 12).getDate();
  const weeks = Math.ceil((lead + days) / 7);
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => new Date(y, m - 1, 1 - lead + w * 7 + d, 12)),
  );
}

/** A day shows this many nights by name. More than that is a count, which the day's own link would not hold. */
const MAX_IN_DAY = 3;

export default function EventsClient({
  events,
  canManage,
}: {
  events: StockEventDto[];
  canManage: boolean;
}) {
  const t = useTranslations("stock");
  const { href } = useStock();
  const locale = useLocale();
  const phone = usePhone();
  const todayIso = today();
  /** The day a new event is being made on: today from the header, a picked day from the calendar. */
  const [making, setMaking] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState(todayIso.slice(0, 7));

  const fmt = useMemo(
    () => ({
      month: new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }),
      weekday: new Intl.DateTimeFormat(locale, { weekday: "short" }),
      day: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }),
    }),
    [locale],
  );
  const monthName = (d: Date) => {
    const label = fmt.month.format(d);
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  // Newest first, as they arrive (lib/data/stock.ts orders them so).
  const latest = events[0];
  const q = foldForSearch(query.trim());

  /** Every match of a search, as rows under their month. */
  const matches = useMemo(() => {
    if (!q) return [];
    const out: { key: string; label: string; events: StockEventDto[] }[] = [];
    for (const e of events) {
      if (!foldForSearch(e.name).includes(q) && !e.date.includes(q)) continue;
      const key = e.date.slice(0, 7);
      const last = out[out.length - 1];
      if (last?.key === key) last.events.push(e);
      else out.push({ key, label: monthName(dayOf(e.date)), events: [e] });
    }
    return out;
    // monthName only reads fmt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, q, fmt]);

  /** The nights on each day, in the order they were made (oldest first, as a day reads). */
  const byDay = useMemo(() => {
    const map = new Map<string, StockEventDto[]>();
    for (const e of [...events].reverse()) map.set(e.date, [...(map.get(e.date) ?? []), e]);
    return map;
  }, [events]);

  const weeks = useMemo(() => weeksOf(month), [month]);
  const monthDate = dayOf(`${month}-01`);
  // This month's nights, newest first like the rest of the page.
  const inMonth = events.filter((e) => e.date.startsWith(month));

  const figures = (e: StockEventDto) =>
    e.products === 0 ? t("event.noneBooked") : t("counts.products", { count: e.products });

  /** Nights as rows: a search's matches, and the month's nights under the grid on a phone. */
  const rows = (list: StockEventDto[]) => (
    <ul className="divide-y divide-divider">
      {list.map((e) => {
        const isLatest = e.id === latest?.id;
        const day = dayOf(e.date);
        return (
          <li key={e.id} className={cn("relative", isLatest && "bg-accent-soft/30")}>
            <div className="flex items-center gap-4 px-inset py-3">
              <span className="flex w-10 shrink-0 flex-col items-center leading-none">
                <span className="text-lg font-semibold tabular-nums">{day.getDate()}</span>
                <span className="mt-1 text-xs text-muted">{fmt.weekday.format(day)}</span>
              </span>
              <span className="min-w-0 flex-1">
                {/* The whole row is the link: the name's own hit area is stretched over it. */}
                <Link
                  href={href(`/events/${e.id}`)}
                  className="block truncate font-medium after:absolute after:inset-0 after:content-[''] hover:underline"
                >
                  {e.name}
                </Link>
                <span className="block text-xs text-muted tabular-nums">{figures(e)}</span>
              </span>
              {e.soldValueOre > 0 && (
                <span className="shrink-0 text-sm tabular-nums">{formatOreKr(e.soldValueOre)}</span>
              )}
              <IconChevronRight className="size-4 shrink-0 text-muted" />
            </div>
          </li>
        );
      })}
    </ul>
  );

  const actions = (
    <div className="ml-auto flex items-center gap-2">
      {latest && (
        <ButtonLink href={href(`/events/${latest.id}`)} variant="secondary">
          {canManage ? t("event.continue") : t("event.open")}
          <IconChevronRight className="size-4" />
        </ButtonLink>
      )}
      {canManage && (
        <Button onClick={() => setMaking(todayIso)}>
          <IconPlus className="size-4" />
          {t("event.new")}
        </Button>
      )}
    </div>
  );

  const calendar = (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-divider px-inset py-2">
        <h2 className="min-w-0 flex-1 truncate font-semibold">{monthName(monthDate)}</h2>
        {/* Kept on this month too, only hidden: it is taller than the arrows, so coming and going it moved the header.
            No transition while hidden, or the button's own `transition-all` holds it on screen until it has run. */}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setMonth(todayIso.slice(0, 7))}
          className={cn(month === todayIso.slice(0, 7) && "invisible transition-none!")}
        >
          {t("event.calendar.today")}
        </Button>
        <IconButton
          label={t("event.calendar.previous")}
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <IconChevronLeft className="size-4" />
        </IconButton>
        <IconButton label={t("event.calendar.next")} onClick={() => setMonth(shiftMonth(month, 1))}>
          <IconChevronRight className="size-4" />
        </IconButton>
      </div>

      <div className="grid grid-cols-7 border-b border-divider bg-surface/60 text-center text-xs font-medium text-muted">
        {weeks[0].map((d) => (
          <div key={d.getDay()} className="py-1.5">
            {fmt.weekday.format(d)}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {weeks.flat().map((d, i) => {
          const iso = isoOf(d);
          const nights = byDay.get(iso) ?? [];
          const outside = !iso.startsWith(month);
          const isToday = iso === todayIso;
          // Saturday and Sunday, the nights most events fall on, carry a faint tint so the week reads at a glance.
          const weekend = i % 7 >= 5;
          return (
            <div
              key={iso}
              className={cn(
                "group relative min-w-0 border-divider",
                phone ? "min-h-12" : "min-h-16",
                // The grid's rules: a line right of every day but the week's last, under every week but the last.
                i % 7 !== 6 && "border-r",
                i < weeks.length * 7 - 7 && "border-b",
                outside ? "bg-surface/40" : weekend && "bg-surface/20",
              )}
            >
              <div className="flex items-center justify-between px-1.5 pt-1">
                <span
                  className={cn(
                    "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                    outside ? "text-faint" : iso < todayIso && "text-muted",
                    isToday && "bg-foreground font-semibold text-background",
                  )}
                >
                  {d.getDate()}
                </span>
                {canManage && !phone && (
                  <IconButton
                    size="sm"
                    reveal
                    label={t("event.calendar.newOn", { date: fmt.day.format(d) })}
                    onClick={() => setMaking(iso)}
                  >
                    <IconPlus className="size-3.5" />
                  </IconButton>
                )}
              </div>

              {phone ? (
                nights.length > 0 && (
                  <div className="flex justify-center gap-0.5 pb-1.5 pt-0.5">
                    {nights.slice(0, MAX_IN_DAY).map((e) => (
                      <span
                        key={e.id}
                        className={cn(
                          "size-1.5 rounded-full",
                          outside ? "bg-faint" : "bg-action-from",
                        )}
                      />
                    ))}
                  </div>
                )
              ) : (
                <ul className={cn("space-y-0.5 px-1 pb-1.5 pt-0.5", outside && "opacity-60")}>
                  {nights.slice(0, MAX_IN_DAY).map((e) => (
                    <li key={e.id}>
                      <Link
                        href={href(`/events/${e.id}`)}
                        title={e.name}
                        className={cn(
                          "block rounded-control border-l-2 border-action-from px-1.5 py-0.5 text-xs transition-colors",
                          e.id === latest?.id
                            ? "bg-action-from/20 hover:bg-action-from/30"
                            : "bg-action-from/10 hover:bg-action-from/20",
                        )}
                      >
                        <span className="block truncate font-semibold">{e.name}</span>
                        <span className="block truncate text-muted tabular-nums">
                          {e.soldValueOre > 0 ? formatOreKr(e.soldValueOre) : figures(e)}
                        </span>
                      </Link>
                    </li>
                  ))}
                  {nights.length > MAX_IN_DAY && (
                    <li className="px-1.5 text-xs text-muted">
                      {t("event.calendar.more", { count: nights.length - MAX_IN_DAY })}
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );

  return (
    <PageShell title={t("event.title")} width="content">
      <>
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-full min-w-0 sm:w-auto sm:max-w-sm sm:flex-1">
            <SearchInput
              placeholder={t("event.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {actions}
        </div>

        {q ? (
          matches.length > 0 ? (
            <Card className="divide-y divide-divider overflow-hidden">
              {matches.map((m) => (
                <section key={m.key}>
                  <h2 className="border-b border-border bg-surface/60 px-inset py-1.5 text-xs font-medium text-muted">
                    {m.label}
                  </h2>
                  {rows(m.events)}
                </section>
              ))}
            </Card>
          ) : (
            <Card>
              <EmptyNote size="page">{t("event.noMatch")}</EmptyNote>
            </Card>
          )
        ) : (
          <>
            {calendar}
            {/* On a phone the grid only marks the nights, so the month's nights are listed under it. */}
            {phone && (
              <Card className="overflow-hidden">
                {inMonth.length > 0 ? (
                  rows(inMonth)
                ) : (
                  <EmptyNote>
                    {events.length === 0
                      ? t("event.empty")
                      : t("event.calendar.noneInMonth", { month: monthName(monthDate) })}
                  </EmptyNote>
                )}
              </Card>
            )}
          </>
        )}
      </>

      {making && <EventDialog date={making} onClose={() => setMaking(null)} />}
    </PageShell>
  );
}
