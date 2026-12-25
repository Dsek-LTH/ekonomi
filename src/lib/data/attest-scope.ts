// Which utlägg a person may attest, as a Prisma filter. Must agree with `canAttestAllocation`
// (domain/permissions.ts), which still decides the buttons and the API write check.
import "server-only";

import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/server/db";
import {
  costCentreWhereForPrefixes,
  getPrefixes,
  getResultUnitOwners,
  ownedResultUnits,
  resultUnitNameForCode,
} from "@/lib/server/result-units";
import { fallsToAdmins, isAdmin } from "@/lib/domain/permissions";
import type { Viewer } from "@/lib/domain/types";

/**
 * The utlägg waiting for attest that fall to the firmatecknare: some allocation still unsigned that nobody but
 * an ADMIN may attest (fallsToAdmins). Empty for anyone else. Few rows wait for attest at a time, so they are
 * read and decided here rather than in SQL, which cannot ask "is there another owner".
 */
export async function fallbackAttestIds(viewer: Viewer): Promise<string[]> {
  if (!isAdmin(viewer.capabilities)) return [];
  const [waiting, owners, prefixes] = await Promise.all([
    prisma.expense.findMany({
      where: {
        status: "PENDING_APPROVAL",
        submitterId: { not: viewer.id },
        allocations: { some: { approvedById: null } },
      },
      select: {
        id: true,
        submitterId: true,
        allocations: {
          where: { approvedById: null },
          select: { costCenter: { select: { code: true } } },
        },
      },
    }),
    getResultUnitOwners(),
    getPrefixes(),
  ]);
  return waiting
    .filter((e) =>
      e.allocations.some((a) =>
        fallsToAdmins(resultUnitNameForCode(a.costCenter.code, prefixes), e.submitterId, owners),
      ),
    )
    .map((e) => e.id);
}

/**
 * Everything the viewer may attest, read clause for clause off `canAttestAllocation`.
 * `ownUnits` drops the skattmästare's blanket clause (nav counts, "Min resultatenhet").
 * `fallback` gives back, of that blanket clause, the utlägg only the firmatecknare can attest (fallbackAttestIds):
 * what waits on them, for their counts, as against all they may attest.
 * No attest authority gives a filter matching nothing, not an empty `OR`.
 */
export async function attestScopeWhere(
  viewer: Viewer,
  { ownUnits = false, fallback = false }: { ownUnits?: boolean; fallback?: boolean } = {},
): Promise<Prisma.ExpenseWhereInput> {
  const notMine: Prisma.ExpenseWhereInput = { submitterId: { not: viewer.id } };

  if (!ownUnits && isAdmin(viewer.capabilities)) return notMine;

  const authority: Prisma.ExpenseWhereInput[] = [];

  const { prefixes } = await ownedResultUnits(viewer);
  if (prefixes.length) {
    authority.push({
      allocations: { some: { costCenter: costCentreWhereForPrefixes(prefixes) } },
    });
  }

  if (fallback) {
    const ids = await fallbackAttestIds(viewer);
    if (ids.length) authority.push({ id: { in: ids } });
  }

  // `id: undefined` would be no filter; a contradiction matches nothing.
  if (authority.length === 0) return { id: { in: [] } };

  return { AND: [notMine, { OR: authority }] };
}
