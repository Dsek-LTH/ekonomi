// Learns the levfaktura reading's model (src/lib/domain/invoice-extract/model.json) from the labelled training
// invoices. For each field and invoice, the model chooses among that invoice's candidates and "not printed", and
// learns to choose the labelled one (a softmax over the choices, with a little weight decay). Only numbers go into
// model.json: no word of an invoice.
//
//   pnpm invoices:train [--split train] [--epochs 400]
//
// Then `pnpm invoices:bench` measures it on the validation set.
import { writeFile } from "node:fs/promises";
import {
  loadLabels,
  loadManifest,
  loadSplit,
  mainFile,
  OWN_NAMES,
  same,
  readAsApp,
  wanted,
} from "./invoice-data";
import { arg } from "./outside-next";
import { FIELD_KEYS, type FieldKey } from "../src/lib/domain/invoice-extract/lexicon";
import { fit, type Choice } from "./softmax-fit";

async function main() {
  const { candidatesOf, FEATURES } = await import("../src/lib/domain/invoice-extract");
  const { SECTION } = await import("../src/lib/domain/section");
  const manifest = await loadManifest();
  const labels = await loadLabels();
  const split = await loadSplit();
  const keys = (split[(arg("split") ?? "train") as keyof typeof split] ?? []).filter((k) =>
    labels.has(k),
  );
  const epochs = Number(arg("epochs") ?? 400);
  const K = FEATURES.length;

  // Per field, per invoice: the candidates' features, and which of them are right (none right: "not printed").
  const data = new Map<FieldKey, Choice[]>(FIELD_KEYS.map((f) => [f, []]));
  const reach = new Map<FieldKey, { printed: number; found: number }>(
    FIELD_KEYS.map((f) => [f, { printed: 0, found: 0 }]),
  );
  for (const key of keys) {
    const label = labels.get(key)!;
    const file = manifest[key]?.files[mainFile(label)];
    if (!file) continue;
    const doc = await readAsApp(file.path);
    const cands = candidatesOf(doc.words, { ownOrgNo: SECTION.orgNo, ownNames: OWN_NAMES });
    for (const f of FIELD_KEYS) {
      const want = wanted(f, label.fields[f]);
      const mine = cands.filter((c) => c.field === f);
      const right = want == null ? [] : mine.flatMap((c, i) => (same(f, c.value, want) ? [i] : []));
      const r = reach.get(f)!;
      if (want != null) {
        r.printed++;
        if (right.length) r.found++;
      }
      // A value printed but never a candidate teaches nothing about which candidate is right: left out.
      if (want != null && right.length === 0) continue;
      data.get(f)!.push({ x: mine.map((c) => c.features), right, printed: want != null });
    }
  }

  // Fields printed too seldom to learn on their own learn with one printed the same way: a plusgiro is found as a
  // bankgiro is, by its label and its check digit.
  const POOLED: Partial<Record<FieldKey, FieldKey>> = { plusgiro: "bankgiro" };
  const model: Record<string, { weights: number[]; none: number }> = {};
  for (const f of FIELD_KEYS) {
    const with_ = POOLED[f];
    const choices = with_ ? [...data.get(f)!, ...data.get(with_)!] : data.get(f)!;
    const { weights, none, loss } = fit(choices, K, epochs);
    model[f] = { weights, none };
    const r = reach.get(f)!;
    console.log(
      `${f.padEnd(14)} ${choices.length} invoices, loss ${loss.toFixed(3)}, a candidate is right on ${r.found} of ${r.printed} printed`,
    );
  }
  await writeFile(
    new URL("../src/lib/domain/invoice-extract/model.json", import.meta.url),
    JSON.stringify(model, null, 1) + "\n",
  );
  console.log("model.json written");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
