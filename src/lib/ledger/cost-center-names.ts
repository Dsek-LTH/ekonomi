import { prisma } from "@/lib/server/db";

/** The names of these cost centres by code, for the ones a report knows only the code of. */
export async function costCenterNames(codes: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(codes)];
  if (wanted.length === 0) return new Map();
  const known = await prisma.costCenter.findMany({
    where: { code: { in: wanted } },
    select: { code: true, name: true },
  });
  return new Map(known.map((c) => [c.code, c.name]));
}
