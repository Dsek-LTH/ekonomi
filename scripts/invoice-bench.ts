// How well the levfaktura reading does on the test set from scripts/invoice-dataset.ts, labelled by hand
// (labels/<key>.json, see LABELLING.md in the data folder). docs/invoice-ocr.md has the results.
//
//   pnpm invoices:bench [--split validation] [--refresh [text]] [--show dueDate|all]
//   pnpm invoices:bench --make-split
//   pnpm invoices:bench --warm          every downloaded document read into the cache
//
// Each document's text (its text layer, or the OCR service at OCR_URL) is read once and cached in `cache/`, with how
// long it took, so a change to the extraction is measured in a second. --make-split divides the labelled invoices by
// supplier, so the validation and test sets hold layouts the training set has never shown: 60 / 20 / 20, by a hash of
// the supplier, so it is the same on every run.
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DATA,
  loadLabels,
  loadManifest,
  loadSplit,
  mainFile,
  refreshArg,
  same,
  readAsApp,
  textOf,
  wanted,
  type Doc,
} from "./invoice-data";
import { arg, flag } from "./outside-next";
import { FIELD_KEYS, type FieldKey } from "../src/lib/domain/invoice-extract/lexicon";
import type { DocumentMark } from "../src/lib/document-marks";

type Read = {
  fields: Partial<Record<FieldKey, unknown>>;
  where: Partial<Record<FieldKey, DocumentMark>>;
};

async function main() {
  const manifest = await loadManifest();
  const labels = await loadLabels();

  if (flag("warm")) {
    const paths = Object.values(manifest).flatMap((e) => e.files.map((f) => f.path));
    let n = 0;
    for (const path of paths) {
      await textOf(path, refreshArg());
      if (++n % 50 === 0) console.log(`  ${n} of ${paths.length}`);
    }
    console.log(`${paths.length} documents read`);
    return;
  }

  if (flag("make-split")) {
    const split = { train: [] as string[], validation: [] as string[], test: [] as string[] };
    for (const key of [...labels.keys()].sort()) {
      const supplier = manifest[key]?.fortnox.supplierNumber ?? key;
      const h =
        createHash("sha256").update(`levfaktura:${supplier}`).digest().readUInt32BE(0) / 2 ** 32;
      split[h < 0.6 ? "train" : h < 0.8 ? "validation" : "test"].push(key);
    }
    await writeFile(join(DATA, "split.json"), JSON.stringify(split, null, 1));
    console.log(
      `split: ${split.train.length} train, ${split.validation.length} validation, ${split.test.length} test`,
    );
    return;
  }

  const which = arg("split") ?? "validation";
  if (which === "test" && !flag("really")) {
    console.error("The test set is kept for the last measurement. Pass --really to run it.");
    process.exit(2);
  }
  const split = which === "all" ? null : await loadSplit();
  const keys = split
    ? (split[which as keyof typeof split] ?? []).filter((k) => labels.has(k))
    : [...labels.keys()];

  const { markOfWords } = await import("../src/lib/document-marks");

  const { extractionOf } = await import("../src/lib/server/invoice-prefill");

  /** As the app reads it: the reading it would believe, the fields, and a mark on each. */
  async function read(path: string): Promise<Read & { doc: Doc }> {
    const doc = await readAsApp(path, refreshArg());
    const x = extractionOf(doc);
    const where: Read["where"] = {};
    for (const [f, found] of Object.entries(x.found)) {
      const m = markOfWords(found.words, doc.words);
      if (m) where[f as FieldKey] = m;
    }
    return { fields: x.fields, where, doc };
  }

  type Outcome = "correct" | "wrong" | "missed" | "spurious" | "empty";
  const tally = new Map<FieldKey, Record<Outcome, number> & { marked: number; markedOk: number }>();
  for (const f of FIELD_KEYS)
    tally.set(f, {
      correct: 0,
      wrong: 0,
      missed: 0,
      spurious: 0,
      empty: 0,
      marked: 0,
      markedOk: 0,
    });
  const times: Record<string, number[]> = { text: [], ocr: [], none: [] };
  const extractMs: number[] = [];
  const show = arg("show");

  for (const key of keys) {
    const label = labels.get(key)!;
    const file = manifest[key]?.files[mainFile(label)];
    if (!file) continue;
    const t = performance.now();
    const { fields: got, where, doc } = await read(file.path);
    extractMs.push(performance.now() - t);
    times[doc.source]!.push(doc.ms);

    for (const field of FIELD_KEYS) {
      const want = wanted(field, label.fields[field]);
      const have = got[field] ?? null;
      const t = tally.get(field)!;
      const outcome: Outcome =
        want == null
          ? have == null
            ? "empty"
            : "spurious"
          : have == null
            ? "missed"
            : same(field, have, want)
              ? "correct"
              : "wrong";
      t[outcome]++;
      const printed = label.fields[field]?.printed;
      if (outcome === "correct" && printed) {
        // Marked where it is printed: every word of the value lies inside the mark, and nothing else does but its
        // label and punctuation.
        const mark = where[field];
        t.marked++;
        if (mark) {
          const pad = 0.002;
          const inside = (w: Doc["words"][number]) => {
            const cx = (w.x0 + w.x1) / 2;
            const cy = (w.y0 + w.y1) / 2;
            return (
              w.page === mark.page &&
              cx >= mark.x0 - pad &&
              cx <= mark.x1 + pad &&
              cy >= mark.y0 - pad &&
              cy <= mark.y1 + pad
            );
          };
          // The currency is no part of the value: a mark on the number alone is on the value alone.
          const tokens = printed
            .split(/\s+/)
            .filter((tok) => tok && !/^(sek|kr|kr\.|:-)$/i.test(tok));
          const labelWords = (label.fields[field]?.label ?? "").toLowerCase().split(/\s+/);
          const within = doc.words.filter(inside);
          // A number by its digits: "556677-8899" is printed inside "SE556677889901".
          const digits = (x: string) => x.replace(/\D/g, "");
          const part = (w: string, tok: string) =>
            w.includes(tok) ||
            tok.includes(w) ||
            (digits(tok).length >= 6 && digits(w).includes(digits(tok)));
          const covers = tokens.every((tok) => within.some((w) => part(w.text, tok)));
          const only = within.every(
            (w) =>
              tokens.some((tok) => part(w.text, tok)) ||
              labelWords.some(
                (l) =>
                  l && w.text.toLowerCase().replace(/[:.]$/, "").startsWith(l.replace(/[:.]$/, "")),
              ) ||
              /^[\s:.\-\u2013]+$/.test(w.text) ||
              /^(sek|kr|kr\.|:-)$/i.test(w.text),
          );
          if (covers && only) t.markedOk++;
          else if (show === `marks:${field}`)
            console.log(`  ${key} ${field} marked loosely: ${within.map((w) => w.text).join(" ")}`);
        }
      }
      if ((show === field || show === "all") && outcome !== "correct" && outcome !== "empty") {
        console.log(
          `  ${key} ${field} ${outcome}: want ${JSON.stringify(want)} got ${JSON.stringify(have)} (${doc.source})`,
        );
      }
    }
  }

  const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)} %` : "-");
  console.log(`\n${which}: ${keys.length} invoices\n`);
  console.log(
    "| Field | Right | Wrong | Missed | Filled, not printed | Marked on the value alone |",
  );
  console.log("|---|---|---|---|---|---|");
  let right = 0;
  let all = 0;
  let wrong = 0;
  for (const [field, t] of tally) {
    const printed = t.correct + t.wrong + t.missed;
    right += t.correct + t.empty;
    wrong += t.wrong + t.spurious;
    all += printed + t.spurious + t.empty;
    console.log(
      `| ${field} | ${t.correct} of ${printed} (${pct(t.correct, printed)}) | ${t.wrong} | ${t.missed} | ${t.spurious} | ${pct(t.markedOk, t.marked)} |`,
    );
  }
  console.log(
    `\nAll fields right (a value or rightly none): ${pct(right, all)} (${right} of ${all}), filled wrong: ${pct(wrong, all)} (${wrong})`,
  );
  const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1]! : 0);
  for (const [source, xs] of Object.entries(times)) {
    if (xs.length)
      console.log(`Reading, ${source}: ${xs.length} documents, median ${median(xs)} ms`);
  }
  console.log(`Extraction: median ${median(extractMs).toFixed(1)} ms`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
