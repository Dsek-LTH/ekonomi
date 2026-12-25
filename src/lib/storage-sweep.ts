// Which stored files nothing points at (scripts/gc-receipts.ts). Kept apart from the script so it can be tested:
// a mistake here deletes verifikat.

// An upload writes its bytes before its row, so a younger object may be an upload in flight.
const GRACE_MS = 60 * 60 * 1000; // 1 hour

/** The kinds of file whose rows the script reads. Anything else in the bucket is reported and never deleted. */
export const OWNED_PREFIXES = [
  "receipts/",
  "supplier-invoices/",
  "expenses/",
  "income/",
  "avatars/",
] as const;

export function sweep<O extends { key: string; lastModified: Date }, R extends { key: string }>(
  objects: readonly O[],
  rows: readonly R[],
  now: number,
): { orphans: O[]; recent: O[]; unknown: O[]; missing: R[] } {
  const referenced = new Set(rows.map((r) => r.key));
  const present = new Set(objects.map((o) => o.key));
  const orphans: O[] = [];
  const recent: O[] = [];
  const unknown: O[] = [];
  for (const o of objects) {
    if (referenced.has(o.key)) continue;
    if (!OWNED_PREFIXES.some((p) => o.key.startsWith(p))) unknown.push(o);
    else if (now - o.lastModified.getTime() < GRACE_MS) recent.push(o);
    else orphans.push(o);
  }
  return { orphans, recent, unknown, missing: rows.filter((r) => !present.has(r.key)) };
}
