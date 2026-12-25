// The levfaktura OCR's test set, fetched from Fortnox: every supplier invoice with what it was booked as, and the
// files attached to it. Read only. Run locally against the service connection, which needs the `archive` and
// `connectfile` scopes (lib/fortnox/index.ts):
//
//   pnpm invoices:dataset [--out ~/ekonomi-invoice-data] [--since 2022-01-01]
//
// The documents carry account numbers and names, so they are written outside the repo and never committed.
// `manifest.json` there holds, per invoice, the booked fields and the files saved under `files/`. Run it again to
// pick up new invoices: an invoice already in the manifest is not fetched again.
import { extOf, get, json } from "./fortnox-download";
import { arg } from "./outside-next";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const OUT = resolve((arg("out") ?? "~/ekonomi-invoice-data").replace(/^~/, homedir()));
/** Only invoices dated on or after this (YYYY-MM-DD). */
const SINCE = arg("since");

interface Booked {
  givenNumber: string;
  supplierNumber: string | null;
  supplierName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  total: number | null; // SEK
  roundOff: number | null; // SEK, signed
  ocr: string | null;
  yourReference: string | null;
  ourReference: string | null;
  currency: string | null;
  cancelled: boolean;
  booked: boolean;
  comments: string | null;
}

interface Entry {
  fortnox: Booked;
  supplier: { orgNo: string | null; bankgiro: string | null; plusgiro: string | null } | null;
  files: { fileId: string; name: string; path: string }[];
}

const s = (v: unknown) => (v == null || v === "" ? null : String(v));
const n = (v: unknown) => (v == null || v === "" ? null : Number(v));

async function main() {
  const { getServiceToken } = await import("../src/lib/fortnox");
  const token = await getServiceToken();
  await mkdir(join(OUT, "files"), { recursive: true });

  const manifestPath = join(OUT, "manifest.json");
  const manifest: Record<string, Entry> = await readFile(manifestPath, "utf8")
    .then((t) => JSON.parse(t) as Record<string, Entry>)
    .catch(() => ({}));
  const save = () => writeFile(manifestPath, JSON.stringify(manifest, null, 1));

  const suppliers = new Map<string, Entry["supplier"]>();
  for (let page = 1; ; page++) {
    const d = await json<{
      Suppliers?: {
        SupplierNumber: string;
        OrganisationNumber?: string;
        BG?: string;
        PG?: string;
      }[];
      MetaInformation?: { "@TotalPages"?: number };
    }>(token, `/suppliers?limit=500&page=${page}`);
    for (const x of d.Suppliers ?? [])
      suppliers.set(x.SupplierNumber, {
        orgNo: s(x.OrganisationNumber),
        bankgiro: s(x.BG),
        plusgiro: s(x.PG),
      });
    if (page >= (d.MetaInformation?.["@TotalPages"] ?? 1)) break;
  }

  // Every supplier invoice, newest first. The list ignores `financialyear`, and a GivenNumber is the company's
  // running number, unique across years.
  const given: string[] = [];
  for (let page = 1; ; page++) {
    const d = await json<{
      SupplierInvoices?: { GivenNumber: string | number; InvoiceDate?: string }[];
      MetaInformation?: { "@TotalPages"?: number };
    }>(token, `/supplierinvoices?limit=500&page=${page}&sortby=invoicedate&sortorder=descending`);
    for (const i of d.SupplierInvoices ?? []) {
      if (SINCE && (i.InvoiceDate ?? "") < SINCE) continue;
      given.push(String(i.GivenNumber));
    }
    if (page >= (d.MetaInformation?.["@TotalPages"] ?? 1)) break;
  }
  console.log(`${given.length} supplier invoices`);

  let done = 0;
  for (const key of given) {
    if (manifest[key]) continue;
    const { SupplierInvoice: i } = await json<{ SupplierInvoice: Record<string, unknown> }>(
      token,
      `/supplierinvoices/${encodeURIComponent(key)}`,
    );
    const supplierNumber = s(i.SupplierNumber);
    const entry: Entry = {
      fortnox: {
        givenNumber: key,
        supplierNumber,
        supplierName: s(i.SupplierName),
        invoiceNumber: s(i.InvoiceNumber),
        invoiceDate: s(i.InvoiceDate),
        dueDate: s(i.DueDate),
        total: n(i.Total),
        roundOff: n(i.RoundOffValue),
        ocr: s(i.OCR),
        yourReference: s(i.YourReference),
        ourReference: s(i.OurReference),
        currency: s(i.Currency),
        cancelled: i.Cancelled === true,
        booked: i.Booked === true,
        comments: s(i.Comments),
      },
      supplier: supplierNumber ? (suppliers.get(supplierNumber) ?? null) : null,
      files: [],
    };

    const conns = await json<{
      SupplierInvoiceFileConnections?: { FileId: string; Name?: string }[];
    }>(
      token,
      `/supplierinvoicefileconnections?supplierinvoicenumber=${encodeURIComponent(key)}`,
    ).catch((e: Error) => {
      console.warn(`  ${key}: file connections: ${e.message}`);
      return { SupplierInvoiceFileConnections: [] };
    });
    for (const [k, c] of (conns.SupplierInvoiceFileConnections ?? []).entries()) {
      const res = await get(token, `/archive/${encodeURIComponent(c.FileId)}`);
      if (!res.ok) {
        console.warn(
          `  ${key}: file ${c.FileId}: ${res.status} ${(await res.text()).slice(0, 200)}`,
        );
        continue;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const name = c.Name ?? c.FileId;
      const path = `files/${key}-${k}.${extOf(bytes, res.headers.get("content-type"), name)}`;
      const exists = await stat(join(OUT, path)).catch(() => null);
      if (!exists) await writeFile(join(OUT, path), bytes);
      entry.files.push({ fileId: c.FileId, name, path });
    }
    manifest[key] = entry;
    await save();
    if (++done % 50 === 0) console.log(`  ${done} of ${given.length}`);
  }

  const all = Object.values(manifest);
  console.log(
    `${all.length} invoices, ${all.filter((e) => e.files.length).length} with files, in ${OUT}`,
  );
}

main()
  .then(async () => {
    const { prisma } = await import("../src/lib/server/db");
    await prisma.$disconnect();
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
