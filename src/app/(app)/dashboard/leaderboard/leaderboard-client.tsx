"use client";

// Översikt's Topplista. Everyone sees the ten best redovisningsbetyg and their own number under them, never their
// place, so nobody reads how far down they are. The holders of MEMBER_SCORE_VIEW can switch to every member, lowest
// first, which is where the treasury finds who needs a hand. Either way a row opens the same breakdown the member
// sees on their own profile.
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Card, CardBody } from "@/components/ui/card";
import { EmptyNote } from "@/components/ui/empty-state";
import { SearchInput } from "@/components/ui/search-input";
import { IconChevronRight, IconList, IconTrophy } from "@/components/ui/icons";
import { MemberScorePanel, ScoreNumber } from "@/components/member-score";
import { UserAvatar } from "@/components/ui/avatar";
import { useProgressRouter } from "@/components/shell/route-progress";
import type { MemberScoreRow } from "@/lib/data/member-score";
import { foldForSearch } from "@/lib/domain/search";
import { cn } from "@/lib/ui/utils";

const BASE = "/dashboard/leaderboard";
const ALL = `${BASE}?view=all`;

/** One place on the list: the name and the number, nothing the score is made of. */
export interface Leader {
  userId: string;
  name: string;
  score: number;
  /** Shared by equal scores: 1, 2, 2, 4. */
  place: number;
}

const MEDALS: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };

export function LeaderboardClient({
  leaders,
  userId,
  own,
  all,
  canSeeAll,
  selected,
}: {
  leaders: Leader[];
  userId: string;
  /** The reader's own score, or null while they have none. */
  own: number | null;
  /** Every member, for MEMBER_SCORE_VIEW on `?view=all`. */
  all: MemberScoreRow[] | null;
  canSeeAll: boolean;
  selected: MemberScoreRow | null;
}) {
  const t = useTranslations("score.leaderboard");
  const router = useProgressRouter();
  // The toggle moves on the click, not when the server has answered with the other list.
  const [shownView, setShownView] = useState<"top" | "all">(all ? "all" : "top");
  const [seen, setSeen] = useState(all !== null);
  if ((all !== null) !== seen) {
    setSeen(all !== null);
    setShownView(all ? "all" : "top");
  }

  if (selected) {
    return (
      <PageShell title={selected.name} width="content" back={ALL}>
        <Card>
          <CardBody className="space-y-5">
            <div className="flex items-center gap-3">
              <UserAvatar userId={selected.userId} name={selected.name} size="md" />
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold">{selected.name}</h2>
                <p className="truncate text-sm text-muted">{selected.email}</p>
              </div>
            </div>
            <MemberScorePanel score={selected.score} own={false} />
          </CardBody>
        </Card>
      </PageShell>
    );
  }

  const listed = leaders.some((l) => l.userId === userId);

  return (
    <PageShell
      title={t("title")}
      width="content"
      // Which members are listed, in the switch every list uses for that (Mina / Alla on Utlägg).
      collections={
        canSeeAll
          ? {
              label: t("viewLabel"),
              value: shownView,
              options: [
                { value: "top", label: t("top"), icon: IconTrophy },
                { value: "all", label: t("all"), icon: IconList },
              ],
              onChange: (v) => {
                const next = v === "all" ? "all" : "top";
                setShownView(next);
                router.push(next === "all" ? ALL : BASE);
              },
            }
          : undefined
      }
    >
      {all ? (
        <Everyone rows={all} />
      ) : (
        <Card>
          {leaders.length === 0 ? (
            <EmptyNote>{t("empty")}</EmptyNote>
          ) : (
            <ol className="divide-y divide-divider">
              {leaders.map((l) => {
                const mine = l.userId === userId;
                const row = (
                  <>
                    <span
                      aria-label={t("place", { place: l.place })}
                      className={cn(
                        "w-7 shrink-0 text-center tabular-nums",
                        MEDALS[l.place] ? "text-xl leading-none" : "text-sm font-medium text-muted",
                      )}
                    >
                      {MEDALS[l.place] ?? l.place}
                    </span>
                    <UserAvatar userId={l.userId} name={l.name} size="md" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {l.name}
                      {mine && <span className="ml-1.5 text-muted">({t("you")})</span>}
                    </span>
                    <ScoreNumber value={l.score} />
                  </>
                );
                // A score viewer opens the breakdown, the reader their own on the profile. Nobody else's opens.
                const href = canSeeAll ? `${BASE}?id=${l.userId}` : mine ? "/profile" : null;
                const cls = cn(
                  "flex items-center gap-3 px-inset py-3",
                  mine && "bg-action-from/[0.06]",
                  href && "hover:bg-hover",
                );
                return (
                  <li key={l.userId}>
                    {href ? (
                      <Link href={href} className={cls}>
                        {row}
                        <IconChevronRight className="size-4 shrink-0 text-muted" />
                      </Link>
                    ) : (
                      <div className={cls}>{row}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          {/* The reader's own number when they are not on the list. Their place is not shown. */}
          {!listed && (
            <Link
              href="/profile"
              className="flex items-center gap-3 border-t border-border px-inset py-3 hover:bg-hover"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t("ownScore")}</span>
                {own === null && <span className="block text-xs text-muted">{t("ownNone")}</span>}
              </span>
              {own !== null && <ScoreNumber value={own} />}
              <IconChevronRight className="size-4 shrink-0 text-muted" />
            </Link>
          )}
        </Card>
      )}
    </PageShell>
  );
}

/** Lowest first, "Ny" after everyone with a score, then most waiting. */
const byConcern = (a: MemberScoreRow, b: MemberScoreRow) =>
  (a.score.score ?? 101) - (b.score.score ?? 101) ||
  b.score.waiting.length - a.score.waiting.length ||
  a.name.localeCompare(b.name, "sv");

/** Every member, for MEMBER_SCORE_VIEW: lowest first, searchable, each opening their breakdown. */
function Everyone({ rows }: { rows: MemberScoreRow[] }) {
  const t = useTranslations("score.list");
  const [query, setQuery] = useState("");
  const q = foldForSearch(query.trim());
  const shown = rows
    .filter((r) => !q || foldForSearch(r.name).includes(q) || foldForSearch(r.email).includes(q))
    .sort(byConcern);

  return (
    <div className="flex flex-col gap-4">
      <SearchInput
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("search")}
      />
      <Card>
        {shown.length === 0 ? (
          <EmptyNote>{rows.length === 0 ? t("empty") : t("noMatch")}</EmptyNote>
        ) : (
          <ul className="divide-y divide-divider">
            {shown.map((r) => (
              <li key={r.userId}>
                <Link
                  href={`${BASE}?id=${r.userId}`}
                  className="flex items-center gap-3 px-inset py-3 hover:bg-hover"
                >
                  <UserAvatar userId={r.userId} name={r.name} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{r.name}</span>
                    <span className="block truncate text-xs text-muted">
                      <WaitingSummary row={r} />
                    </span>
                  </span>
                  <ScoreNumber value={r.score.score} quiet />
                  <IconChevronRight className="size-4 shrink-0 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/** "2 köp väntar, äldsta 44 dagar, 1 attest väntar", or that nothing does. */
function WaitingSummary({ row }: { row: Pick<MemberScoreRow, "score"> }) {
  const t = useTranslations("score.list");
  const { waiting, attestWaiting } = row.score;
  const parts = [
    waiting.length > 0 && t("waitingSummary", { count: waiting.length, days: waiting[0].days }),
    attestWaiting.length > 0 && t("attestSummary", { count: attestWaiting.length }),
  ].filter(Boolean);
  return <>{parts.length ? parts.join(", ") : t("upToDate")}</>;
}
