import "server-only";

import { prisma } from "@/lib/server/db";
import { canReviewOwnBooking } from "@/lib/domain/permissions";
import { reviewBlocker } from "@/lib/domain/review";
import { bookedByOf } from "@/lib/server/review";
import type { During } from "@/lib/server/fiscal-year";
import type { Capability } from "@/lib/domain/types";

/** Konterade by this viewer, so waiting on somebody else to bokföra them. */
export async function getOwnBookedIds(
  viewer: {
    id: string;
    capabilities: readonly Capability[];
  },
  /** The räkenskapsår, by purchase date, as the Utlägg list. */
  { during }: { during?: During } = {},
): Promise<string[]> {
  const booked = await prisma.expense.findMany({
    where: { status: "BOOKED", ...(during ? { purchaseDate: during } : {}) },
    select: { id: true },
  });
  const ids = booked.map((e) => e.id);
  const by = await bookedByOf(ids);
  const exempt = canReviewOwnBooking(viewer.capabilities);

  return ids.filter(
    (id) => reviewBlocker({ exempt, viewerId: viewer.id, bookedBy: by.get(id) ?? [] }) !== null,
  );
}
