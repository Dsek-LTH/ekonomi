// Reconciles the bucket against the database: the only objects that belong in
// storage are the ones some row points at (receipts, levfaktura documents,
// rendered utläggsräkningar and intäktsräkningar, profile pictures).
//
// The delete routes remove the object before the row and refuse to drop the
// row if that fails, so a live server does not create orphans and on a healthy
// system this finds nothing. It exists for what the request path cannot cover:
// an upload whose rollback could not reach storage, and rows deleted straight
// from the database or Studio, where the Expense→Receipt cascade runs somewhere
// storage cannot see it.
//
//   pnpm receipts:gc            # report what is orphaned, change nothing
//   pnpm receipts:gc --delete   # actually remove it
//
// Reporting is the default because this deletes verifikat when it is wrong, and
// the cheap way to find out that it is wrong is to read the list first.
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/lib/generated/prisma/client";
import { bucket, deleteKeys, listObjects } from "./storage-admin";
import { sweep } from "../src/lib/storage-sweep";

// Standalone run: load .env ourselves, as seed.ts does.
import { loadEnvFile } from "./load-env";

loadEnvFile();

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// Every column that names a stored file. A new one has to be added here, and its prefix to OWNED_PREFIXES.
async function storedFiles(): Promise<{ what: string; key: string }[]> {
  const [receipts, invoiceDocuments, expenses, incomeReports, users] = await Promise.all([
    prisma.receipt.findMany({ select: { id: true, objectKey: true } }),
    prisma.supplierInvoiceDocument.findMany({ select: { id: true, objectKey: true } }),
    prisma.expense.findMany({
      where: { documentKey: { not: null } },
      select: { id: true, documentKey: true },
    }),
    prisma.incomeReport.findMany({
      where: { documentKey: { not: null } },
      select: { id: true, documentKey: true },
    }),
    prisma.user.findMany({
      where: { avatarKey: { not: null } },
      select: { id: true, avatarKey: true },
    }),
  ]);
  return [
    ...receipts.map((r) => ({ what: `kvitto ${r.id}`, key: r.objectKey })),
    ...invoiceDocuments.map((d) => ({ what: `fakturadokument ${d.id}`, key: d.objectKey })),
    ...expenses.map((e) => ({ what: `utläggsräkning ${e.id}`, key: e.documentKey! })),
    ...incomeReports.map((r) => ({ what: `intäktsräkning ${r.id}`, key: r.documentKey! })),
    ...users.map((u) => ({ what: `profilbild ${u.id}`, key: u.avatarKey! })),
  ];
}

async function main() {
  const shouldDelete = process.argv.includes("--delete");

  // Files before rows: a file whose row is written in between is then seen as referenced.
  const objects = await listObjects();
  const rows = await storedFiles();
  const { orphans, recent, unknown, missing } = sweep(objects, rows, Date.now());

  console.log(`Bucket ${bucket()}: ${objects.length} objekt, ${rows.length} filer i databasen.`);

  // The opposite failure, which this script cannot repair but should not stay
  // quiet about: a row whose bytes are gone is a verifikat nobody can produce.
  if (missing.length > 0) {
    console.warn(`\n⚠  ${missing.length} fil(er) saknas i storage:`);
    for (const r of missing) console.warn(`   ${r.what} → ${r.key}`);
  }

  if (recent.length > 0) {
    console.log(
      `\n${recent.length} orefererade objekt yngre än 1 h, hoppas över (pågående uppladdning?).`,
    );
  }

  if (unknown.length > 0) {
    console.warn(`\n⚠  ${unknown.length} objekt av okänt slag, tas aldrig bort härifrån:`);
    for (const o of unknown) console.warn(`   ${o.key}  (${mb(o.size)})`);
  }

  if (orphans.length === 0) {
    console.log("\nInget att rensa.");
    return;
  }

  const total = orphans.reduce((sum, o) => sum + o.size, 0);
  console.log(`\n${orphans.length} föräldralösa objekt (${mb(total)}):`);
  for (const o of orphans) console.log(`   ${o.key}  (${mb(o.size)})`);

  if (!shouldDelete) {
    console.log("\nTorrkörning. Kör med --delete för att ta bort det ovanstående.");
    return;
  }
  const failures = await deleteKeys(orphans.map((o) => o.key));
  for (const f of failures) console.error(`   kunde inte ta bort ${f.key}: ${f.message}`);
  console.log(`Tog bort ${orphans.length - failures.length} av ${orphans.length} objekt.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
