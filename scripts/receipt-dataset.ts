// Utlägg receipts from Fortnox, for training a receipt reader later: every file attached to a voucher dated 2025 or
// 2026 (FROM..TO, the user's choice) whose title carries a student id (`PU er1234ke-s Mat till ...`, as an utlägg's
// voucher is titled), with the voucher it
// is attached to (its rows: account, cost centre, project, amount). Read only. Run locally against the service
// connection, which needs the `archive` and `connectfile` scopes (lib/fortnox/index.ts):
//
//   pnpm receipts:dataset [--out ~/ekonomi-receipt-data]
//
// Receipts carry members' names and card digits, so they are written outside the repo and never committed.
// `manifest.json` there holds, per file, the voucher and where the file was saved under `files/`. Run it again to
// pick up new ones: a file already in the manifest is not fetched again.
import Module from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadEnvFile } from "./load-env";

loadEnvFile();

// lib/fortnox imports `server-only`, which Next provides and a tsx script does not have.
const load = (Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown })._load;
(Module as unknown as { _load: typeof load })._load = (req, ...rest) =>
  req === "server-only" ? {} : load(req, ...rest);

const API = "https://api.fortnox.se/3";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const OUT = resolve((arg("out") ?? "~/ekonomi-receipt-data").replace(/^~/, homedir()));

/** The vouchers wanted, by their date. */
const FROM = arg("from") ?? "2025-01-01";
const TO = arg("to") ?? "2026-12-31";

/** A Lund student id, as in "er1234ke-s": letters, four digits, letters, "-s". */
export const STUDENT_ID = /(?:^|[^a-z0-9])[a-z]{2,4}\d{4}[a-z]{1,3}-s(?:[^a-z0-9]|$)/i;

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
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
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

/** What a file is, by its first bytes: Fortnox's content type is not always set. */
function extOf(bytes: Uint8Array, name: string): string {
  if (bytes[0] === 0x25 && bytes[1] === 0x50) return "pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  return name.split(".").pop()?.toLowerCase() || "bin";
}

interface Connection {
  FileId: string;
  Name?: string;
  VoucherDescription?: string;
  VoucherNumber?: number;
  VoucherSeries?: string;
  VoucherYear?: number;
}

interface Entry {
  fileId: string;
  name: string;
  path: string;
  voucher: {
    series: string | null;
    number: number | null;
    /** Fortnox's financial year id, not the calendar year. */
    yearId: number | null;
    description: string | null;
    date: string | null;
    rows: {
      account: number;
      debit: number;
      credit: number;
      costCenter: string | null;
      project: string | null;
      description: string | null;
    }[];
  } | null;
}

async function main() {
  const { getServiceToken } = await import("../src/lib/fortnox");
  const token = await getServiceToken();
  await mkdir(join(OUT, "files"), { recursive: true });

  const manifestPath = join(OUT, "manifest.json");
  const manifest: Record<string, Entry> = await readFile(manifestPath, "utf8")
    .then((t) => JSON.parse(t) as Record<string, Entry>)
    .catch(() => ({}));
  const save = () => writeFile(manifestPath, JSON.stringify(manifest, null, 1));

  const all: Connection[] = [];
  for (let page = 1; ; page++) {
    const d = await json<{
      VoucherFileConnections?: Connection[];
      MetaInformation?: { "@TotalPages"?: number };
    }>(token, `/voucherfileconnections?limit=500&page=${page}`);
    all.push(...(d.VoucherFileConnections ?? []));
    if (page >= (d.MetaInformation?.["@TotalPages"] ?? 1)) break;
  }
  // A connection names its voucher's financial year by Fortnox's id for it: the years that overlap FROM..TO.
  const years = await json<{ FinancialYears?: { Id: number; FromDate: string; ToDate: string }[] }>(
    token,
    "/financialyears",
  );
  const yearIds = new Set(
    (years.FinancialYears ?? [])
      .filter((y) => y.ToDate >= FROM && y.FromDate <= TO)
      .map((y) => y.Id),
  );
  const wanted = all.filter(
    (c) =>
      STUDENT_ID.test(c.VoucherDescription ?? "") &&
      c.VoucherYear != null &&
      yearIds.has(c.VoucherYear),
  );
  console.log(
    `${all.length} files on vouchers, ${wanted.length} on a voucher titled with a student id, in years ${[...yearIds].join(", ")}`,
  );

  const vouchers = new Map<string, Entry["voucher"]>();
  let done = 0;
  for (const c of wanted) {
    if (manifest[c.FileId]) continue;
    const vkey = `${c.VoucherSeries}-${c.VoucherNumber}-${c.VoucherYear}`;
    if (!vouchers.has(vkey) && c.VoucherSeries && c.VoucherNumber != null) {
      const v = await json<{ Voucher: Record<string, unknown> }>(
        token,
        `/vouchers/${encodeURIComponent(c.VoucherSeries)}/${c.VoucherNumber}?financialyear=${c.VoucherYear}`,
      ).catch((e: Error) => {
        console.warn(`  voucher ${vkey}: ${e.message}`);
        return null;
      });
      const rows = (v?.Voucher.VoucherRows as Record<string, unknown>[] | undefined) ?? [];
      vouchers.set(
        vkey,
        v
          ? {
              series: c.VoucherSeries,
              number: c.VoucherNumber,
              yearId: c.VoucherYear ?? null,
              description: (v.Voucher.Description as string) || null,
              date: (v.Voucher.TransactionDate as string) || null,
              rows: rows
                .filter((r) => r.Removed !== true)
                .map((r) => ({
                  account: Number(r.Account),
                  debit: Number(r.Debit ?? 0),
                  credit: Number(r.Credit ?? 0),
                  costCenter: (r.CostCenter as string) || null,
                  project: (r.Project as string) || null,
                  description: (r.Description as string) || null,
                })),
            }
          : null,
      );
    }
    const voucher = vouchers.get(vkey) ?? null;
    // Only a voucher dated in FROM..TO: a financial year can reach past either end.
    if (!voucher?.date || voucher.date < FROM || voucher.date > TO) continue;
    const res = await get(token, `/archive/${encodeURIComponent(c.FileId)}`);
    if (!res.ok) {
      console.warn(`  ${c.FileId}: ${res.status} ${(await res.text()).slice(0, 200)}`);
      continue;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const path = `files/${c.FileId}.${extOf(bytes, c.Name ?? "")}`;
    await writeFile(join(OUT, path), bytes);

    manifest[c.FileId] = {
      fileId: c.FileId,
      name: c.Name ?? "",
      path,
      voucher,
    };
    await save();
    if (++done % 50 === 0) console.log(`  ${done} of ${wanted.length}`);
  }
  await save();
  console.log(`done: ${Object.keys(manifest).length} receipts in ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
