import { describe, expect, it } from "vitest";
import {
  notFood,
  grossAlready,
  onlyChoice,
  vatTable,
  withVat,
  closestSplit,
  nearestSplit,
} from "./invoice-vat";
import { receiptRows } from "./receipt-rows";
import type { DocWord } from "@/lib/server/pdf-text";

/** An invoice as words: one line of text each, a price at the right edge. */
function invoice(...lines: string[]): DocWord[] {
  return lines.flatMap((text, line) =>
    text.split(" ").map((t, k, all) => {
      const x0 = k === all.length - 1 && /\d,\d\d/.test(t) ? 0.8 : 0.05 + k * 0.06;
      return {
        text: t,
        page: 0,
        x0,
        y0: 0.05 + line * 0.03,
        x1: x0 + 0.05,
        y1: 0.07 + line * 0.03,
        score: 1,
        line,
        start: 0,
      };
    }),
  );
}

const gross = (...lines: string[]) => {
  const words = invoice(...lines);
  return withVat(receiptRows(words), words);
};

describe("vatTable", () => {
  it("pairs each base with the rate on the line under it", () => {
    const t = vatTable(
      invoice(
        "Momspliktigt belopp 3 998,09 SEK",
        "Moms 12% 479,77 SEK",
        "Momspliktigt belopp 538,30 SEK",
        "Moms 25% 134,58 SEK",
        "Summa exkl. moms 4 536,39 SEK",
      ),
    );
    expect([...t.rates]).toEqual([
      [12, { base: 399809, vat: 47977 }],
      [25, { base: 53830, vat: 13458 }],
    ]);
    expect(t.net).toBe(453639);
  });

  it("takes no group of rows named for its rate for the moms", () => {
    expect([...vatTable(invoice("Emballage 25% moms 38,40")).rates]).toEqual([]);
  });
});

describe("withVat", () => {
  it("gives a row printing its rate that rate", () => {
    const v = gross(
      "1605-03 La Trappe Dubbel 48 23,26 25 % 1.116,48",
      "91104 Pant burk 1 kr 2 19,20 25 % 38,40",
    );
    expect(v.map((r) => [r.net, r.amount, r.rate])).toEqual([
      [111648, 139560, 25],
      [3840, 4800, 25],
    ]);
  });

  it("leaves a row printed with its moms as it is", () => {
    const v = gross(
      "1012186 Sandwich Press SEK 559,20 1 25 % 699,00",
      "Fakturaavgift 19,20 1 25 % 24,00",
    );
    expect(v.map((r) => [r.net, r.amount])).toEqual([
      [55920, 69900],
      [1920, 2400],
    ]);
  });

  it("with one rate in the table, gives it to every row and keeps the table's moms", () => {
    const v = gross(
      "Hyra ljud 1,00 st 1 000,00",
      "Hyra ljus 1,00 st 600,00",
      "Summa exkl. moms 1 600,00",
      "Moms 25% 400,00",
    );
    expect(v.map((r) => r.amount)).toEqual([125000, 75000]);
    expect(v.every((r) => r.rate === 25)).toBe(true);
  });

  it("with two rates, finds the rows of each when only one set of them makes up a base", () => {
    const v = gross(
      "Hamburgerfärs 6,000 ST 149,90 899,40",
      "Ölglas 50cl 2,000 ST 16,90 33,80",
      "Ölglas 50cl 2,000 ST 16,90 33,80",
      "Tallrik 22cm 3,000 ST 31,90 95,70",
      "Momspliktigt belopp 899,40",
      "Moms 12% 107,93",
      "Momspliktigt belopp 163,30",
      "Moms 25% 40,83",
    );
    expect(v.map((r) => r.rate)).toEqual([12, 25, 25, 25]);
    expect(v.reduce((s, r) => s + r.amount, 0)).toBe(89940 + 16330 + 10793 + 4083);
  });

  it("with several sets making up each rate, takes one that does and says which rows were moved for it", () => {
    const v = gross(
      "Mjölk 1,000 ST 20,00",
      "Juice 1,000 ST 20,00",
      "Bröd 1,000 ST 10,00",
      "Ost 1,000 ST 10,00",
      "Momspliktigt belopp 30,00",
      "Moms 12% 3,60",
      "Momspliktigt belopp 30,00",
      "Moms 25% 7,50",
    );
    const at = (rate: number) => v.filter((r) => r.rate === rate);
    expect(at(25).reduce((s, r) => s + r.net, 0)).toBe(3000);
    expect(at(12).reduce((s, r) => s + r.net, 0)).toBe(3000);
    expect(at(25).every((r) => r.guess === "tie")).toBe(true);
    expect(v.reduce((s, r) => s + r.amount, 0)).toBe(6000 + 360 + 750);
  });

  it("with a row missing, goes by the names at the invoice's own rates and says so", () => {
    const v = gross(
      "GAS TRÄKNIV 100P 1,00 ST 19,90",
      "GAR PASTA 500G 1,00 ST 100,00",
      "GAR RIS 1KG 1,00 ST 60,00",
      "Momspliktigt belopp 79,80",
      "Moms 25% 19,95",
      "Momspliktigt belopp 260,00",
      "Moms 6% 15,60",
    );
    expect(v.map((r) => [r.rate, r.amount, r.guess])).toEqual([
      [25, 2488, "sum"],
      [6, 10600, "sum"],
      [6, 6360, "sum"],
    ]);
  });

  it("tells three rates apart", () => {
    const v = gross(
      "PANT ENG PET 8,00 ST 1,79 14,32",
      "GAS TRÄKNIV 100P 1,00 ST 19,90",
      "GAR PASTA 500G 1,00 ST 100,00",
      "Bok 1,00 ST 61,00",
      "Momspliktigt belopp 19,90",
      "Moms 25% 4,98",
      "Momspliktigt belopp 100,00",
      "Moms 12% 12,00",
      "Momspliktigt belopp 61,00",
      "Moms 6% 3,66",
      "Momsfritt belopp 0% 14,32",
    );
    expect(v.map((r) => r.rate)).toEqual([0, 25, 12, 6]);
    expect(v.some((r) => r.guess)).toBe(false);
  });

  it("takes no fat or strength in a name for a rate", () => {
    const v = gross(
      "GAR GRÄDDFIL 5DL 12% 2,00 ST 17,90 35,80",
      "GAS TRÄGAFFEL 100P 1,00 ST 19,90 19,90",
      "Momspliktigt belopp 19,90",
      "Moms 25% 4,98",
      "Momspliktigt belopp 35,80",
      "Moms 6% 2,15",
    );
    expect(v.map((r) => r.rate)).toEqual([6, 25]);
  });

  it("on a long invoice, gives 25 % to the rows that are no food when they make up its base", () => {
    const v = gross(
      "GAS MOZZA 2,5KG RIVEN 22% 2,00 ST 189,90 379,80",
      "GAR PASTA 500G LASAGNE 7,00 ST 17,90 125,30",
      "GAR FUSILLI 500G 1,00 ST 14,90",
      "MOROT 1KG 3,00 ST 11,90 35,70",
      "SPE TALLRIK 50P 22CM FLAT 2,00 ST 29,90 59,80",
      "GAS TRÄGAFFEL 100P 1,00 ST 19,90",
      "ZIP KNIV 100P TRÄ VAX 1,00 ST 25,90",
      "NOR BILJETTBLOCK 1-100VIT 1,00 ST 12,90",
      "NOR BILJETTBLOCK 1-100GRÖ 1,00 ST 12,90",
      "PANT ENG PET >1L 8,00 ST 1,79 14,32",
      "Momspliktigt belopp 131,40",
      "Moms 25% 32,85",
      "Momspliktigt belopp 555,70",
      "Moms 6% 33,34",
      "Momsfritt belopp 0% 14,32",
    );
    expect(v.map((r) => r.rate)).toEqual([6, 6, 6, 6, 25, 25, 25, 25, 25, 0]);
    expect(v.reduce((s, r) => s + r.amount, 0)).toBe(13140 + 3285 + 55570 + 3334 + 1432);
  });

  it("leaves rows as printed with no moms table and no rates", () => {
    const v = gross("Vidarefakturering mat 1.00 st 995,00", "Hyra teknik 1.00 st 3403,00");
    expect(v.map((r) => [r.net, r.amount])).toEqual([
      [99500, 99500],
      [340300, 340300],
    ]);
  });

  it("leaves rows as printed when they add up to the total, not the base", () => {
    const v = gross(
      "Kaffe 1,000 ST 125,00",
      "Te 1,000 ST 125,00",
      "Momspliktigt belopp 200,00",
      "Moms 25% 50,00",
    );
    expect(v.map((r) => r.amount)).toEqual([12500, 12500]);
  });
});

describe("onlyChoice", () => {
  it("counts rows alike as one item", () => {
    expect(
      onlyChoice(
        [
          { amount: 3380, count: 2 },
          { amount: 9570, count: 1 },
        ],
        16330,
      ),
    ).toEqual([2, 1]);
  });
  it("gives up on two ways", () => {
    expect(
      onlyChoice(
        [
          { amount: 100, count: 1 },
          { amount: 100, count: 1 },
        ],
        100,
      ),
    ).toBeNull();
  });
});

describe("grossAlready", () => {
  it("tells a sum with moms from one without", () => {
    expect(grossAlready("Sandwich Press SEK 559,20 1 25 %", 69900, 25)).toBe(true);
    expect(grossAlready("La Trappe 48 23,26 25 %", 111648, 25)).toBe(false);
  });
});

describe("closestSplit", () => {
  const item = (amount: number, guess = false, count = 1) => ({ amount, guess, count });

  it("keeps the guess when it makes the sum", () => {
    expect(closestSplit([item(1990, true), item(3000)], 1990)).toEqual([1, 0]);
  });

  it("changes the fewest items that make the sum, either way", () => {
    // 50 is also 20 + 30, but one item is nearer the guess than two.
    expect(closestSplit([item(100, true), item(50), item(20), item(30)], 150)).toEqual([
      1, 1, 0, 0,
    ]);
    expect(closestSplit([item(100, true), item(40, true), item(70)], 100)).toEqual([1, 0, 0]);
  });

  it("moves some of several rows alike", () => {
    expect(closestSplit([item(100, true), item(30, false, 3)], 160)).toEqual([1, 2]);
  });

  it("gives nothing when two changes are as near, or none makes it", () => {
    expect(closestSplit([item(100, true), item(50), item(50)], 150)).toBeNull();
    expect(closestSplit([item(100, true), item(50)], 137)).toBeNull();
  });
});

describe("notFood", () => {
  it("knows strong drink by its strength, and cream by its unit", () => {
    expect(notFood("FRA VODKA 70CL 37,5% PREM")).toBe(true);
    expect(notFood("STA STAROPRAMEN 50CL 5% 40,000 ST")).toBe(true);
    expect(notFood("LÄTTÖL 33CL 2,1% 24,00 ST")).toBe(false);
    expect(notFood("VAL VISPGRÄDDE 1L 38% LF")).toBe(false);
  });
});

describe("nearestSplit", () => {
  const row = (amount: number, guess = false) => ({ amount, guess });

  it("makes the sum with the fewest rows changed", () => {
    expect(nearestSplit([row(100, true), row(20), row(30), row(50)], 150)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("holds with rows below zero", () => {
    const rows = [row(100, true), row(-40), row(70), row(-30, true)];
    const taken = nearestSplit(rows, 60)!;
    expect(rows.reduce((s, r, i) => (taken[i] ? s + r.amount : s), 0)).toBe(60);
  });

  it("gives nothing when no rows make it", () => {
    expect(nearestSplit([row(100), row(50)], 120)).toBeNull();
  });
});
