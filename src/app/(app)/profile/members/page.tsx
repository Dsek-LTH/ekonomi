import { redirect } from "next/navigation";

// Medlemmar moved to Översikt's Topplista, where the holders of MEMBER_SCORE_VIEW switch to every member. An old link
// lands on the same list, or on the same member's breakdown.
export default async function ProfileMembersPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;
  redirect(
    id ? `/dashboard/leaderboard?id=${encodeURIComponent(id)}` : "/dashboard/leaderboard?view=all",
  );
}
