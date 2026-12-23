// Free-text search in the database, ignoring case and accents, so "vina" finds "Viña".
//
// Prisma's `contains` with mode "insensitive" is ILIKE, which folds case but not accents, and a
// where clause cannot call a function. So the matching rows are found here with unaccent() and
// handed back as ids, which the caller puts in its Prisma where as `{ id: { in: ids } }`.
// The extension is created by the 20261129120000_unaccent_search migration.
//
// The lists searched are small (a student union's year), so an id list per column is cheap.
import "server-only";

import { Prisma } from "../generated/prisma/client";
import { prisma } from "./db";

/** The columns free-text search reads, per table. Names go into SQL, so only these are allowed. */
const SEARCHABLE = {
  User: ["name", "email"],
  OutboundEmail: ["subject"],
  Expense: ["title", "reference"],
  Verification: ["description"],
  ResultUnit: ["name"],
  ResultUnitIncome: ["properName"],
  SupplierInvoice: [
    "reference",
    "description",
    "supplierName",
    "invoiceNumber",
    "fortnoxGivenNumber",
  ],
  BankTransaction: ["description"],
} as const;

type Table = keyof typeof SEARCHABLE;

/** Ids of the rows in `table` where any of `columns` contains `query`, ignoring case and accents. */
export async function idsMatching<T extends Table>(
  table: T,
  columns: readonly (typeof SEARCHABLE)[T][number][],
  query: string,
): Promise<string[]> {
  const q = query.trim();
  const allowed: readonly string[] = SEARCHABLE[table];
  if (!q || !columns.length || !columns.every((c) => allowed.includes(c))) return [];
  // strpos rather than LIKE, so a % or _ typed in the search is just a character.
  const any = Prisma.join(
    columns.map(
      (c) =>
        Prisma.sql`strpos(unaccent(lower(${Prisma.raw(`"${c}"`)})), unaccent(lower(${q}::text))) > 0`,
    ),
    " OR ",
  );
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE ${any}`;
  return rows.map((r) => r.id);
}
