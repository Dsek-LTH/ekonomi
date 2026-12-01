import { requireUser } from "@/lib/server/current-user";
import { canViewMemberScores } from "@/lib/domain/permissions";
import { getMemberScoreRow, getMemberScores, type MemberScoreRow } from "@/lib/data/member-score";
import { titled } from "@/lib/server/page-title";
import { LeaderboardClient, type Leader } from "./leaderboard-client";

export const generateMetadata = titled("leaderboard");

/** How many places the topplista shows. Only the top, so nobody is shown at the bottom. */
const PLACES = 10;

// Översikt's Topplista: the ten best redovisningsbetyg, for everyone. Holders of MEMBER_SCORE_VIEW also get every
// member (`?view=all`, lowest first) and one member's breakdown (`?id=`). Everyone else is sent the top ten's names
// and numbers only, never what a score is made of.
export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; id?: string }>;
}) {
  const user = await requireUser();
  const viewer = canViewMemberScores(user.capabilities);
  const { view, id } = await searchParams;

  const rows = await getMemberScores();
  const scored = rows
    .filter((r): r is MemberScoreRow & { score: { score: number } } => r.score.score !== null)
    .sort((a, b) => b.score.score - a.score.score || a.name.localeCompare(b.name, "sv"));
  // Shared places for equal scores: 1, 2, 2, 4.
  const leaders: Leader[] = scored.slice(0, PLACES).map((r) => ({
    userId: r.userId,
    name: r.name,
    score: r.score.score,
    place: scored.findIndex((s) => s.score.score === r.score.score) + 1,
  }));
  const own = rows.find((r) => r.userId === user.id)?.score.score ?? null;

  // Somebody with nothing in the year is not listed, but a link may name them.
  const selected =
    viewer && id ? (rows.find((r) => r.userId === id) ?? (await getMemberScoreRow(id))) : null;

  return (
    <LeaderboardClient
      leaders={leaders}
      userId={user.id}
      own={own}
      all={viewer && view === "all" ? rows : null}
      canSeeAll={viewer}
      selected={selected}
    />
  );
}
