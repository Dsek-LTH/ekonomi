// The moms of an invoice's rows once somebody has set a rate by hand (components/receipt/use-receipt-rows.ts). The
// first guess is lib/domain/invoice-vat.ts, on the server. This is on its own, since the browser needs no more of it.

/** The rates a row can be given, in per cent. */
export const VAT_RATES = [25, 12, 6, 0] as const;

/** Rounded to öre, keeping the sum: the largest remainders get the öre left over. */
export function apportion(exact: number[], total: number): number[] {
  const floor = exact.map(Math.floor);
  let left = total - floor.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floor[i]!++;
    left--;
  }
  return floor;
}

interface PricedRow {
  /** With moms, öre, signed. */
  amount: number;
  /** Without moms. Left out on a row left as it was printed. */
  net?: number;
  /** Per cent. */
  rate?: number | null;
  /** Why the rate is not certain (lib/domain/invoice-vat.ts). */
  guess?: "tie" | "sum";
}

/** The rows with the rates set by hand (`set`, by place) in them. A rate set by hand is certain. */
export function withRates<T extends PricedRow>(
  rows: readonly T[],
  set: ReadonlyMap<number, number>,
): T[] {
  return rows.map((r, i) => {
    const rate = set.get(i);
    if (rate == null) return r;
    const net = r.net ?? r.amount;
    return { ...r, net, rate, amount: Math.round((net * (100 + rate)) / 100), guess: undefined };
  });
}
