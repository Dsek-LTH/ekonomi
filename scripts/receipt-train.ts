// Learns the receipt model (src/lib/domain/invoice-extract/receipt-model.json) from the utlägg receipts' training
// part (scripts/receipt-data.ts): for the date and the total, which of a receipt's candidates is its voucher's. The
// same candidates and learning as the levfaktura model (scripts/invoice-train.ts, softmax-fit.ts), weighed apart,
// since a receipt prints them otherwise. Only numbers go into the model: no word of a receipt.
//
//   pnpm receipts:train [--epochs 400]
//
// Then `pnpm receipts:bench` measures it on the validation part.
import { writeFile } from "node:fs/promises";
import { arg } from "./outside-next";
import { readReceipt, receiptsOf, todayOf } from "./receipt-data";
import { fit, type Choice } from "./softmax-fit";

async function main() {
  const { candidatesOf, FEATURES, RECEIPT_FIELDS } =
    await import("../src/lib/domain/invoice-extract");
  const receipts = await receiptsOf("train");
  const epochs = Number(arg("epochs") ?? 400);
  const data = new Map<string, Choice[]>(RECEIPT_FIELDS.map((f) => [f, []]));
  const reach = new Map<string, { labelled: number; found: number }>(
    RECEIPT_FIELDS.map((f) => [f, { labelled: 0, found: 0 }]),
  );
  for (const r of receipts) {
    const doc = await readReceipt(r);
    const cands = candidatesOf(doc.words, { today: todayOf(r) });
    for (const f of RECEIPT_FIELDS) {
      const want = f === "amount" ? r.amount : r.date;
      if (want == null) continue;
      const mine = cands.filter((c) => c.field === f);
      const right = mine.flatMap((c, i) =>
        (f === "amount" ? Math.abs(c.value as number) === want : c.value === want) ? [i] : [],
      );
      const n = reach.get(f)!;
      n.labelled++;
      // The voucher's value not on the receipt: a date booked otherwise than printed, a total over several
      // receipts. It says nothing about which candidate is right, so it is left out.
      if (right.length === 0) continue;
      n.found++;
      data.get(f)!.push({ x: mine.map((c) => c.features), right, printed: true });
    }
  }
  const model: Record<string, { weights: number[]; none: number }> = {};
  for (const f of RECEIPT_FIELDS) {
    const { weights, none, loss } = fit(data.get(f)!, FEATURES.length, epochs);
    model[f] = { weights, none };
    const n = reach.get(f)!;
    console.log(
      `${f.padEnd(12)} learnt on ${n.found} receipts, loss ${loss.toFixed(3)} (the voucher's value printed on ${n.found} of ${n.labelled})`,
    );
  }
  await writeFile(
    new URL("../src/lib/domain/invoice-extract/receipt-model.json", import.meta.url),
    JSON.stringify(model, null, 1) + "\n",
  );
  console.log("receipt-model.json written");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
