// 5-fold cross-validation of the receipt model over the training and validation parts (scripts/receipt-data.ts),
// against the date rule (lib/domain/receipt-rows.ts receiptDate): a steadier measure than the validation part alone
// when two ways of reading are near. The test part is left out. Folds go by receipt, the parts' groups kept.
//
//   pnpm receipts:cv
import { createHash } from "node:crypto";
import { loadReceipts, readReceipt, todayOf } from "./receipt-data";
import { fit, type Choice } from "./softmax-fit";
async function main() {
  const { candidatesOf, FEATURES, decide, extractInvoice } =
    await import("../src/lib/domain/invoice-extract");
  const { printedValues, receiptDate } = await import("../src/lib/domain/receipt-rows");
  const rs = (await loadReceipts()).filter((r) => r.split !== "test");
  const fold = (r: (typeof rs)[number]) => createHash("sha256").update(r.key).digest()[1]! % 5;
  const docs = await Promise.all(
    rs.map(async (r) => {
      const doc = await readReceipt(r);
      const today = todayOf(r);
      const cands = candidatesOf(doc.words, { today }).filter(
        (c) => c.field === "invoiceDate" || c.field === "amount",
      );
      const p = printedValues(doc.words);
      return {
        r,
        cands,
        dated: p.dates.some((d) => d.value === r.date),
        totalled:
          r.amount != null && p.amounts.some((a) => Math.abs(a.value as number) === r.amount),
        rule: receiptDate(doc.words, p.dates, extractInvoice(doc.words).fields.invoiceDate, today),
      };
    }),
  );
  let mDate = 0,
    rDate = 0,
    nDate = 0,
    mAmt = 0,
    nAmt = 0;
  for (let k = 0; k < 5; k++) {
    const model: Record<string, { weights: number[]; none: number }> = {};
    for (const f of ["invoiceDate", "amount"] as const) {
      const ch: Choice[] = [];
      for (const d of docs) {
        if (fold(d.r) === k) continue;
        const want = f === "amount" ? d.r.amount : d.r.date;
        if (want == null) continue;
        const mine = d.cands.filter((c) => c.field === f);
        const right = mine.flatMap((c, i) =>
          (f === "amount" ? Math.abs(c.value as number) === want : c.value === want) ? [i] : [],
        );
        if (right.length) ch.push({ x: mine.map((c) => c.features), right, printed: true });
      }
      const { weights, none } = fit(ch, FEATURES.length, 400);
      model[f] = { weights, none };
    }
    for (const d of docs.filter((d) => fold(d.r) === k)) {
      const x = decide(d.cands, model as never).fields;
      if (d.dated) {
        nDate++;
        if (x.invoiceDate === d.r.date) mDate++;
        if (d.rule === d.r.date) rDate++;
      }
      if (d.totalled) {
        nAmt++;
        if (x.amount != null && Math.abs(x.amount) === d.r.amount) mAmt++;
      }
    }
  }
  console.log(
    `date: model ${((100 * mDate) / nDate).toFixed(1)} %, rule ${((100 * rDate) / nDate).toFixed(1)} % of ${nDate}; total: model ${((100 * mAmt) / nAmt).toFixed(1)} % of ${nAmt}`,
  );
}
main();
