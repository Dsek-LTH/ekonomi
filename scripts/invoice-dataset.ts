// The levfaktura OCR's test set, fetched from Fortnox: every supplier invoice with what it was booked as, and the
// files attached to it. Read only. Run locally against the service connection, which needs the `archive` and
// `connectfile` scopes (lib/fortnox/index.ts):
//
//   pnpm invoices:dataset [--out ~/ekonomi-invoice-data] [--since 2022-01-01]
//
// The documents carry account numbers and names, so they are written outside the repo and never committed.
// `manifest.json` there holds, per invoice, the booked fields and the files saved under `files/`. Run it again to
// pick up new invoices: an invoice already in the manifest is not fetched again.
import Module from "node:module";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadEnvFile } from "./load-env";

loadEnvFile();

// lib/fortnox imports `server-only`, which Next provides and a tsx script does not have. It is a guard with nothing
// in it, so here it is nothing.
const load = (Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown })._load;
(Module as unknown as { _load: typeof load })._load = (req, ...rest) =>
  req === "server-only" ? {} : load(req, ...rest);

const API = "https://api.fortnox.se/3";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const OUT = resolve((arg("out") ?? "~/ekonomi-invoice-data").replace(/^~/, homedir()));
/** Only invoices dated on or after this (YYYY-MM-DD). */
const SINCE = arg("since");

// Fortnox allows 25 requests in 5 seconds per token. A little under it.
const GAP_MS = 230;
let last = 0;
async function pace() {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
}

async function get(token: string, path: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await pace();
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 429 && attempt < 5) {
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    return res;
  }
}

async function json<T>(token: string, path: string): Promise<T> {
  const res = await get(token, path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body as T;
}

const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/heic": "heic",
  "image/tiff": "tif",
};

/** What a file is, by its first bytes: Fortnox's content type is not always set. */
function extOf(bytes: Uint8Array, type: string | null, name: string): string {
  if (bytes[0] === 0x25 && bytes[1] === 0x50) return "pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  const byType = type && EXT[type.split(";")[0]!.trim()];
  if (byType) return byType;
  return name.split(".").pop()?.toLowerCase() || "bin";
}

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
