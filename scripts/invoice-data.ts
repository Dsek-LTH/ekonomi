// The levfaktura test set as the bench and the training read it (scripts/invoice-bench.ts, invoice-train.ts): the
// manifest from scripts/invoice-dataset.ts, the hand-made labels, the split, and each document's text, read once and
// cached. Private data: it lives outside the repo, in ~/ekonomi-invoice-data unless --data says otherwise.
import Module from "node:module";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadEnvFile } from "./load-env";
import type { DocumentText } from "../src/lib/server/invoice-prefill";
import type { FieldKey } from "../src/lib/domain/invoice-extract/lexicon";

loadEnvFile();

// lib/server imports `server-only`, which Next provides and a tsx script does not have. It is a guard with nothing
// in it, so here it is nothing.
const load = (Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown })._load;
(Module as unknown as { _load: typeof load })._load = (req, ...rest) =>
  req === "server-only" ? {} : load(req, ...rest);

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
export const flag = (name: string) => process.argv.includes(`--${name}`);

export const DATA = resolve((arg("data") ?? "~/ekonomi-invoice-data").replace(/^~/, homedir()));

export interface LabelField {
  value: string | number | null;
  printed: string | null;
  page: number | null;
  file: number | null;
  label: string | null;
}
export interface Label {
  key: string;
  kind: string;
  source: string;
  fields: Record<FieldKey, LabelField>;
}
export interface Manifest {
  [key: string]: {
    fortnox: { supplierNumber: string | null; supplierName: string | null };
    files: { path: string }[];
  };
}
export type Split = Record<"train" | "validation" | "test", string[]>;
export type Doc = DocumentText & { ms: number };

/** The invoices that are invoices (not reminders, orders or unreadable), by key. */
export async function loadLabels(): Promise<Map<string, Label>> {
  const labels = new Map<string, Label>();
  for (const f of await readdir(join(DATA, "labels"))) {
    if (!f.endsWith(".json")) continue;
    const l = JSON.parse(await readFile(join(DATA, "labels", f), "utf8")) as Label;
    if (["invoice", "credit_note", "payment_notice"].includes(l.kind)) labels.set(l.key, l);
  }
  return labels;
}

export async function loadManifest(): Promise<Manifest> {
  return JSON.parse(await readFile(join(DATA, "manifest.json"), "utf8")) as Manifest;
}

export async function loadSplit(): Promise<Split> {
  return JSON.parse(await readFile(join(DATA, "split.json"), "utf8")) as Split;
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  webp: "image/webp",
};

/**
 * A document's text, from the cache when it is there. `refresh`: "all" reads every document again, "text" only those
 * with a text layer (quick, and enough after a change to how a text layer is read).
 */
export async function textOf(
  path: string,
  refresh: "none" | "text" | "all" = "none",
  { ocr = false }: { ocr?: boolean } = {},
): Promise<Doc> {
  await mkdir(join(DATA, "cache"), { recursive: true });
  const cached = join(DATA, "cache", `${path.replace(/[/\\]/g, "_")}${ocr ? ".ocr" : ""}.json`);
  if (refresh !== "all") {
    const hit = await readFile(cached, "utf8").catch(() => null);
    const doc = hit ? (JSON.parse(hit) as Doc) : null;
    if (doc && (refresh === "none" || doc.source !== "text")) return doc;
  }
  const { documentText } = await import("../src/lib/server/invoice-prefill");
  const ext = path.split(".").pop()!.toLowerCase();
  const bytes = new Uint8Array(await readFile(join(DATA, path)));
  const t = performance.now();
  const doc = await documentText(bytes, MIME[ext] ?? "application/octet-stream", { ocr });
  const out = { ...doc, ms: Math.round(performance.now() - t) };
  await writeFile(cached, JSON.stringify(out));
  return out;
}

export function refreshArg(): "none" | "text" | "all" {
  return arg("refresh") === "text" ? "text" : flag("refresh") ? "all" : "none";
}

/**
 * The document as it came in. An invoice exported from ekonomi was sent to Fortnox behind our own cover sheet
 * (lib/server/invoice-cover.ts), which prints the booked fields: its page is left out, so what is read is the
 * supplier's. A page is the cover when it has "Attesteringar" and our running number (LEV26-0027).
 */
export function withoutCover(doc: Doc): Doc {
  const covers = new Set<number>();
  const pages = new Set(doc.words.map((w) => w.page));
  for (const p of pages) {
    const ws = doc.words.filter((w) => w.page === p);
    if (
      ws.some((w) => w.text === "Attesteringar") &&
      ws.some((w) => /^LEV\d{2}-\d{4}$/.test(w.text))
    )
      covers.add(p);
  }
  if (covers.size === 0) return doc;
  const keep = doc.lines.map((_, i) => !covers.has(doc.boxes[i]?.page ?? -1));
  return {
    ...doc,
    lines: doc.lines.map((l, i) => (keep[i] ? l : "")),
    boxes: doc.boxes.map((b, i) => (keep[i] ? b : undefined)),
    words: doc.words.filter((w) => !covers.has(w.page)),
  };
}

/** The file of an invoice the most fields were read from: the invoice itself, not a specification sent with it. */
export function mainFile(label: Label): number {
  const count = new Map<number, number>();
  for (const f of Object.values(label.fields)) {
    if (f?.value != null && f.file != null) count.set(f.file, (count.get(f.file) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/** Values compared as a person would: dates and amounts exactly, numbers by their digits, names loosely. */
export function same(field: FieldKey, a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == null && b == null;
  const digits = (v: unknown) => String(v).replace(/\D/g, "");
  const loose = (v: unknown) =>
    String(v)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\b(ab|aktiebolag|hb|kb|handelsbolag|inc|ltd|as|aps|oy|gmbh)\b/g, "")
      .replace(/[^a-z0-9]/g, "");
  switch (field) {
    case "amount":
    case "rounding":
      return Number(a) === Number(b);
    case "ocr":
    case "bankgiro":
    case "plusgiro":
    case "supplierOrgNo":
      return digits(a) === digits(b);
    case "invoiceNumber":
      return (
        String(a).replace(/\s/g, "").toLowerCase() === String(b).replace(/\s/g, "").toLowerCase()
      );
    case "ourReference":
    case "yourReference": {
      // The reader leaves out a phone number after the name and our org.nr written into the field
      // ("Kim Andersson/Org nr: 802000-1111"): what is left is the reference.
      const bare = (v: unknown) =>
        loose(
          String(v)
            .replace(/\s*\/\s*org\.?\s*nr:?.*$/i, "")
            .replace(/[,\s]+(tel\.?|telefon)?\s*(\+\d|0)[\d\s-]{6,}$/i, ""),
        );
      return bare(a) === bare(b) && bare(a) !== "";
    }
    case "supplierName":
      return loose(a) === loose(b) && loose(a) !== "";
    default:
      return String(a) === String(b);
  }
}

/** What a label's value should be compared with: placeholders and the buyer's own name are no reference. */
export function wanted(field: FieldKey, f: LabelField | undefined): string | number | null {
  const v = f?.value ?? null;
  if (v == null) return null;
  if (
    (field === "ourReference" || field === "yourReference") &&
    (/^(saknas|x|-)$/i.test(String(v).trim()) ||
      /d-sektionen|datatekniksektionen|\bd-sek\b|dsek/i.test(String(v)))
  )
    return null;
  return v;
}

/** Names the section goes by on an invoice, folded: never the supplier's or a reference. */
export const OWN_NAMES = ["d-sektionen", "d-sek ", "datateknik", "dsek"];

/**
 * A document as the app reads it (lib/server/invoice-prefill.ts readingOf): the text layer, or our OCR's reading when
 * the layer is a scanner's or gives too little and the OCR's is surer. Our attest cover is left out.
 */
export async function readAsApp(
  path: string,
  refresh: "none" | "text" | "all" = "none",
): Promise<Doc> {
  const { readingOf } = await import("../src/lib/server/invoice-prefill");
  const first = withoutCover(await textOf(path, refresh));
  const { text } = await readingOf(first, async () =>
    withoutCover(await textOf(path, refresh, { ocr: true })),
  );
  return text as Doc;
}
