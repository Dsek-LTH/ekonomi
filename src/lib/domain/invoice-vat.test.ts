import { describe, expect, it } from "vitest";
import { grossAlready, onlyChoice, vatTable, withVat } from "./invoice-vat";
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

  it("with two rates and the rows not told apart, shares the moms by amount, right in sum", () => {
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
    expect(v.every((r) => r.rate === null)).toBe(true);
    expect(v.reduce((s, r) => s + r.amount, 0)).toBe(6000 + 360 + 750);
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
