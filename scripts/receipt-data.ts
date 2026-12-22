// The utlägg receipts as the receipt model's training and bench read them (scripts/receipt-train.ts,
// receipt-bench.ts): the files from scripts/receipt-dataset.ts, labelled by the Fortnox voucher each is attached to,
// split once, and each read as the app reads a receipt (api/receipt-rows), cached. Private data: it lives outside the
// repo, in ~/ekonomi-receipt-data unless --data says otherwise.
//
// The labels come from the vouchers, not by hand: the amount is the voucher's total, the date the voucher's date
// (the purchase date the member gave). Either is a label only where it is printed on the receipt, which the training
// checks. A voucher with several files has one total for them all, so its files have no amount.
import Module from "node:module";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadEnvFile } from "./load-env";
import type { DocumentText } from "../src/lib/server/invoice-prefill";
import type { DocWord } from "../src/lib/server/pdf-text";

loadEnvFile();

// lib/server imports `server-only`, which Next provides and a tsx script does not have.
const load = (Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown })._load;
(Module as unknown as { _load: typeof load })._load = (req, ...rest) =>
  req === "server-only" ? {} : load(req, ...rest);

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
export const flag = (name: string) => process.argv.includes(`--${name}`);

export const DATA = resolve((arg("data") ?? "~/ekonomi-receipt-data").replace(/^~/, homedir()));

interface ManifestEntry {
  fileId: string;
  name: string;
  path: string;
  voucher: {
    series: string;
    number: number;
    yearId: number;
    date: string;
    rows: { account: number; debit: number; credit: number }[];
  };
}

export interface Receipt {
  key: string;
  path: string;
  name: string;
  /** The voucher's date, YYYY-MM-DD. */
  date: string;
  /** The voucher's total in öre, a magnitude; null when the voucher has several files. */
  amount: number | null;
  /** Which part it is in, by its voucher: the files of one voucher stay together. */
  split: "train" | "validation" | "test";
}

/** Every receipt with its labels and part. */
export async function loadReceipts(): Promise<Receipt[]> {
  const manifest = JSON.parse(await readFile(join(DATA, "manifest.json"), "utf8")) as Record<
    string,
    ManifestEntry
  >;
  const entries = Object.entries(manifest);
  const voucherOf = (e: ManifestEntry) =>
    `${e.voucher.yearId}:${e.voucher.series}:${e.voucher.number}`;

  // One receipt can be claimed under several vouchers (split in two utlägg, or claimed again behind a new cover), and
  // one voucher can hold several receipts. What belongs together is found by the voucher and by the receipt's own
  // text, its cover cut: a group stays in one part, so no receipt is learnt on and measured on.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const union = (a: string, b: string) => parent.set(find(a), find(b));
  for (const [, e] of entries) {
    const doc = await readReceipt({ path: e.path } as Receipt);
    if (doc.lines.length >= ENOUGH_LINES) {
      const h = `c:${createHash("sha256").update(doc.lines.join("\n")).digest("hex")}`;
      union(`v:${voucherOf(e)}`, h);
    }
  }
  const vouchersIn = new Map<string, Set<string>>();
  for (const [, e] of entries) {
    const g = find(`v:${voucherOf(e)}`);
    vouchersIn.set(g, (vouchersIn.get(g) ?? new Set()).add(voucherOf(e)));
  }
  const filesIn = new Map<string, number>();
  for (const [, e] of entries) filesIn.set(voucherOf(e), (filesIn.get(voucherOf(e)) ?? 0) + 1);

  return entries.map(([key, e]) => {
    const total = Math.round(e.voucher.rows.reduce((s, r) => s + r.debit, 0) * 100);
    const group = find(`v:${voucherOf(e)}`);
    // The voucher's total is the receipt's only when the voucher has this one file, the receipt is claimed under
    // this voucher alone (not split over two utlägg), and there is a total at all.
    const sure = filesIn.get(voucherOf(e)) === 1 && vouchersIn.get(group)!.size === 1 && total > 0;
    // 70 % to learn on, 15 % to measure while working, 15 % kept for one last measurement.
    const h = createHash("sha256").update(group).digest()[0]! / 256;
    return {
      key,
      path: e.path,
      name: e.name,
      date: e.voucher.date,
      amount: sure ? total : null,
      split: h < 0.7 ? "train" : h < 0.85 ? "validation" : "test",
    };
  });
}

/** The part asked for with --split (validation unless said), the test part only with --really. */
export function partArg(fallback: Receipt["split"] = "validation"): Receipt["split"] {
  const part = (arg("split") ?? fallback) as Receipt["split"];
  if (part === "test" && !flag("really")) {
    console.error("The test part is measured once, at the end: add --really to use it.");
    process.exit(1);
  }
  return part;
}

/**
 * A page that is no receipt but the cover it was booked with: the old system's "Expense Report" and our own
 * "Utläggsräkning" (the attest page). Both print the booked date and amount, the very labels, so a cover read would
 * teach the model to read the cover.
 */
function coverPages(words: readonly DocWord[]): Set<number> {
  const covers = new Set<number>();
  const byPage = new Map<number, string[]>();
  for (const w of words) byPage.set(w.page, [...(byPage.get(w.page) ?? []), w.text.toLowerCase()]);
  for (const [page, ws] of byPage) {
    const text = ws.join(" ");
    if (
      /expense report/.test(text) ||
      /utläggsräkning/.test(text) ||
      (/attesteringar/.test(text) && /stil-id/.test(text))
    )
      covers.add(page);
  }
  return covers;
}

function withoutCovers(doc: DocumentText): DocumentText {
  const covers = coverPages(doc.words);
  if (covers.size === 0) return doc;
  const keep = doc.lines.map((_, i) => !covers.has(doc.boxes[i]?.page ?? -1));
  // A word's line indexes the lines kept: renumbered as they were dropped.
  const renumbered: number[] = [];
  keep.reduce((n, k, i) => ((renumbered[i] = n), k ? n + 1 : n), 0);
  return {
    ...doc,
    lines: doc.lines.filter((_, i) => keep[i]),
    boxes: doc.boxes.filter((_, i) => keep[i]),
    words: doc.words
      .filter((w) => !covers.has(w.page))
      .map((w) => ({ ...w, line: renumbered[w.line] ?? w.line })),
  };
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

async function cachedText(path: string, ocr: boolean): Promise<DocumentText> {
  await mkdir(join(DATA, "cache"), { recursive: true });
  const cached = join(DATA, "cache", `${path.replace(/[/\\]/g, "_")}${ocr ? ".ocr" : ""}.json`);
  if (!flag("refresh")) {
    const hit = await readFile(cached, "utf8").catch(() => null);
    if (hit) return JSON.parse(hit) as DocumentText;
  }
  const { documentText } = await import("../src/lib/server/invoice-prefill");
  const ext = path.split(".").pop()!.toLowerCase();
  const bytes = new Uint8Array(await readFile(join(DATA, path)));
  const doc = await documentText(bytes, MIME[ext] ?? "image/jpeg", { ocr });
  await writeFile(cached, JSON.stringify(doc));
  return doc;
}

/** At least this many lines of receipt left beside the cover, or the PDF is read by the OCR instead. */
const ENOUGH_LINES = 3;

/**
 * A receipt as the app would read it, without its cover: the PDF's text, or our OCR's reading when what is left of
 * the text layer is too little (a photo behind a printed cover).
 */
export async function readReceipt(r: Receipt): Promise<DocumentText> {
  const first = withoutCovers(await cachedText(r.path, false));
  if (first.lines.length >= ENOUGH_LINES || !r.path.endsWith(".pdf")) return first;
  return withoutCovers(await cachedText(r.path, true));
}

/**
 * Whether the receipt is read into the cache already, for a first look with --cached while `receipts:read` still
 * runs. A PDF behind a cover may need its OCR reading too, which this does not check: it is read then.
 */
export async function isCached(r: Receipt): Promise<boolean> {
  const hit = await readFile(
    join(DATA, "cache", `${r.path.replace(/[/\\]/g, "_")}.json`),
    "utf8",
  ).catch(() => null);
  return hit !== null;
}

/** The receipts of a part, only those read already with --cached. */
export async function receiptsOf(part: Receipt["split"]): Promise<Receipt[]> {
  const all = (await loadReceipts()).filter((r) => r.split === part);
  if (!flag("cached")) return all;
  const kept = await Promise.all(all.map(isCached));
  return all.filter((_, i) => kept[i]);
}

/** Today as the receipt was booked: a week after its voucher, for the model's "not in the future" feature. */
export const todayOf = (r: Receipt) =>
  new Date(Date.parse(r.date) + 7 * 86_400_000).toISOString().slice(0, 10);
