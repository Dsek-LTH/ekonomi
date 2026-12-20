import { prisma } from "@/lib/server/db";
import { requireUser } from "@/lib/server/current-user";
import { canBookkeep, canLogInToFortnox, hasAttestRole, isAdmin } from "@/lib/domain/permissions";
import { AUDIENCE, SWITCHABLE_KINDS, wants } from "@/lib/domain/notifications";
import { getFortnoxSession } from "@/lib/data/fortnox";
import { getMemberScore } from "@/lib/data/member-score";
import { ownedResultUnits } from "@/lib/server/result-units";
import { ProfileClient } from "./profile-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("profile");

// Min profil: who you are, what you answer for, your betyg, where utlägg are paid out to and which emails come.
export default async function ProfilePage() {
  const user = await requireUser();
  const now = new Date();

  // The only place the treasury's own Fortnox login is read for display.
  const showsFortnox = canLogInToFortnox(user.capabilities);
  const [row, fortnoxSession, score, saved, units, cards, waiting, grants] = await Promise.all([
    prisma.user.findUnique({
      where: { id: user.id },
      select: { avatarKey: true, bankClearingNumber: true, bankAccountNumber: true },
    }),
    showsFortnox ? getFortnoxSession(user.id) : null,
    getMemberScore(user.id),
    prisma.notificationPreference.findMany({
      where: { userId: user.id },
      select: { kind: true, enabled: true },
    }),
    ownedResultUnits(user),
    // The section cards in the member's name that are still in use.
    prisma.card.findMany({
      where: { holderId: user.id, active: true },
      orderBy: { last4: "asc" },
      select: { id: true, last4: true, resultUnit: { select: { name: true } } },
    }),
    // Per card, the purchases nobody has made an utlägg for yet.
    prisma.bankTransaction.groupBy({
      by: ["cardId"],
      where: { card: { holderId: user.id, active: true }, matchedExpense: { is: null } },
      _count: { _all: true },
    }),
    // Personal grants in force now (lib/server/access.ts reads the same window).
    prisma.accessGrant.findMany({
      where: {
        userId: user.id,
        validFrom: { lte: now },
        OR: [{ validUntil: null }, { validUntil: { gt: now } }],
      },
      orderBy: { validUntil: { sort: "asc", nulls: "last" } },
      select: {
        id: true,
        role: true,
        capability: true,
        validUntil: true,
        grantedBy: { select: { name: true } },
      },
    }),
  ]);

  // Only emails this member could actually be sent.
  const reaches = {
    everyone: true,
    attesters: hasAttestRole(user.capabilities) || isAdmin(user.capabilities),
    bookkeepers: canBookkeep(user.capabilities),
    cardHolders: cards.length > 0,
  };
  const choices = new Map(saved.map((p) => [p.kind, p.enabled]));
  const notifications = SWITCHABLE_KINDS.filter((kind) => reaches[AUDIENCE[kind]]).map((kind) => ({
    kind,
    enabled: wants(kind, choices),
  }));
  const waitingOn = new Map(waiting.map((w) => [w.cardId, w._count._all]));

  return (
    <ProfileClient
      userId={user.id}
      hasAvatar={!!row?.avatarKey}
      name={user.name}
      email={user.email}
      roles={user.roles}
      fortnox={showsFortnox ? { session: fortnoxSession } : undefined}
      score={score}
      units={units.names}
      cards={cards.map((c) => ({
        id: c.id,
        last4: c.last4,
        unit: c.resultUnit?.name ?? null,
        waiting: waitingOn.get(c.id) ?? 0,
      }))}
      grants={grants.map((g) => ({
        id: g.id,
        role: g.role,
        capability: g.capability,
        until: g.validUntil?.toISOString() ?? null,
        by: g.grantedBy?.name ?? null,
      }))}
      clearing={row?.bankClearingNumber ?? ""}
      account={row?.bankAccountNumber ?? ""}
      notifications={notifications}
    />
  );
}
