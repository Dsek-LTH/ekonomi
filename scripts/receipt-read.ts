// Reads every receipt once into the cache (scripts/receipt-data.ts), so the training and the bench are quick after.
// Photos and scans go through our OCR service at OCR_URL: a second or two each.
//
//   pnpm receipts:read [--refresh]
import { loadReceipts, readReceipt } from "./receipt-data";

async function main() {
  const receipts = await loadReceipts();
  const t = performance.now();
  let n = 0;
  for (const r of receipts) {
    await readReceipt(r);
    if (++n % 50 === 0)
      console.log(`${n}/${receipts.length} read, ${Math.round((performance.now() - t) / 1000)} s`);
  }
  console.log(`all ${n} read`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
