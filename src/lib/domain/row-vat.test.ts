import { describe, expect, it } from "vitest";
import { withRates } from "./row-vat";

describe("withRates", () => {
  const rows = [
    { net: 1990, amount: 2109, rate: 6, guess: "tie" as const },
    { net: 20000, amount: 21200, rate: 6 },
    { amount: 1000 },
  ];

  it("gives a set row its rate, certain, and leaves the others alone", () => {
    const out = withRates(rows, new Map([[0, 25]]));
    expect(out[0]).toEqual({ net: 1990, amount: 2488, rate: 25 });
    expect(out.slice(1)).toEqual(rows.slice(1));
  });

  it("puts moms on a row left as printed", () => {
    expect(withRates(rows, new Map([[2, 25]]))[2]).toEqual({ net: 1000, amount: 1250, rate: 25 });
  });

  it("changes nothing with nothing set", () => {
    expect(withRates(rows, new Map())).toEqual(rows);
  });
});
