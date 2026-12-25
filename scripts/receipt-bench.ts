// How well a receipt's date and total are read, on a part of the utlägg receipts (scripts/receipt-data.ts),
// against their vouchers: by the levfaktura model, by the date rule (lib/domain/receipt-rows.ts receiptDate) and by
// the receipt model. Counted only where the voucher's value is printed on the receipt, since a value not printed
// cannot be read (a date booked otherwise, a total over several receipts).
//
//   pnpm receipts:bench [--split validation] [--misses]
import { flag } from "./outside-next";
import { partArg, readReceipt, receiptsOf, todayOf } from "./receipt-data";

type Tally = { right: number; wrong: number; empty: number };
const tally = (): Tally => ({ right: 0, wrong: 0, empty: 0 });
const count = (t: Tally, got: unknown, want: unknown) => {
  if (got == null) t.empty++;
  else if (got === want) t.right++;
  else t.wrong++;
};

async function main() {
  const { extractInvoice, extractReceipt } = await import("../src/lib/domain/invoice-extract");
  const { printedValues, receiptDate } = await import("../src/lib/domain/receipt-rows");
  const part = partArg();
  const receipts = await receiptsOf(part);
  const date = { invoice: tally(), rule: tally(), receipt: tally() };
  const amount = { invoice: tally(), receipt: tally() };
  let dated = 0;
  let totalled = 0;
  const misses: string[] = [];
  for (const r of receipts) {
    const doc = await readReceipt(r);
    const today = todayOf(r);
    const printed = printedValues(doc.words);
    const inv = extractInvoice(doc.words).fields;
    const rec = extractReceipt(doc.words, today).fields;
    const abs = (v: number | undefined) => (v == null ? null : Math.abs(v));
    if (printed.dates.some((d) => d.value === r.date)) {
      dated++;
      count(date.invoice, inv.invoiceDate ?? null, r.date);
      count(date.rule, receiptDate(doc.words, printed.dates, inv.invoiceDate, today), r.date);
      count(date.receipt, rec.invoiceDate ?? null, r.date);
      if (rec.invoiceDate !== r.date)
        misses.push(`date   ${r.date} read ${rec.invoiceDate ?? "-"}  ${r.name}`);
    }
    if (r.amount != null && printed.amounts.some((a) => Math.abs(a.value as number) === r.amount)) {
      totalled++;
      count(amount.invoice, abs(inv.amount), r.amount);
      count(amount.receipt, abs(rec.amount), r.amount);
      if (abs(rec.amount) !== r.amount)
        misses.push(
          `amount ${r.amount / 100} read ${rec.amount == null ? "-" : abs(rec.amount)! / 100}  ${r.name}`,
        );
    }
  }
  const row = (name: string, t: Tally, n: number) =>
    `  ${name.padEnd(16)} ${((100 * t.right) / Math.max(1, n)).toFixed(1).padStart(5)} %  right ${t.right}, wrong ${t.wrong}, empty ${t.empty}`;
  console.log(`${part}: ${receipts.length} receipts`);
  console.log(`date, printed on ${dated}:`);
  console.log(row("levfaktura model", date.invoice, dated));
  console.log(row("date rule", date.rule, dated));
  console.log(row("receipt model", date.receipt, dated));
  console.log(`total, printed on ${totalled}:`);
  console.log(row("levfaktura model", amount.invoice, totalled));
  console.log(row("receipt model", amount.receipt, totalled));
  if (flag("misses")) console.log(misses.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
