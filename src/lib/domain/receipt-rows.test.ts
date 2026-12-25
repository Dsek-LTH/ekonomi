import { describe, expect, it } from "vitest";
import { printedValues, receiptDate, receiptRows } from "./receipt-rows";
import type { DocWord } from "@/lib/server/pdf-text";

/** A receipt as words: one line of text each, its words spread over the line, a price at the right edge. */
function receipt(...lines: string[]): DocWord[] {
  return lines.flatMap((text, line) =>
    text.split(" ").map((t, k, all) => {
      const x0 = k === all.length - 1 && /\d,\d\d/.test(t) ? 0.8 : 0.05 + k * 0.05;
      return {
        text: t,
        page: 0,
        x0,
        y0: 0.05 + line * 0.03,
        x1: x0 + 0.07,
        y1: 0.07 + line * 0.03,
        score: 1,
        line,
        start: 0,
      };
    }),
  );
}

const read = (...lines: string[]) =>
  receiptRows(receipt(...lines)).map((r) => [r.text, r.amount] as const);

describe("receiptRows", () => {
  it("leaves out what the moms is reckoned on and a group's sum under its rows", () => {
    expect(
      read(
        "1605-03 La Trappe Dubbel fl. 33 cl 7 FL33cl 48 23,26 25 % 1.116,48",
        "9386-03 S:t Eriks Rabarber Sur fl. 33 4,7 FL33cl 24 22,02 25 % 528,48",
        "Öl klass 3 1.644,96",
        "9577-15 Local Hard Seltzer burk 33 cl 4,5 Burk33 24 18,26 25 % 438,24",
        "EJ ANGIVEN 438,24",
        "Momspl. belopp 2.083,20 SEK",
        "Momsbelopp 25% 520,80",
      ),
    ).toEqual([
      ["1605-03 La Trappe Dubbel fl. 33 cl 7 FL33cl 48 23,26 25 %", 111648],
      ["9386-03 S:t Eriks Rabarber Sur fl. 33 4,7 FL33cl 24 22,02 25 %", 52848],
      ["9577-15 Local Hard Seltzer burk 33 cl 4,5 Burk33 24 18,26 25 %", 43824],
    ]);
  });

  it("leaves out a total with a scrap of another receipt before it", () => {
    expect(
      read(
        "Gustave Lorentz Riesling Res 750",
        "2225701 26 * 125,00 3 250,00",
        "KOPIA Totalt 650,00 2600.00 3250,00",
        "S Totalt SEK 3.250,00",
        "Colgate Total 2 24,90 49,80",
      ),
    ).toEqual([
      ["Gustave Lorentz Riesling Res 750", 325000],
      ["Colgate Total 2 24,90", 4980],
    ]);
  });

  it("takes a unit price under a priced row, the card slip and the moms table for no rows", () => {
    expect(
      read(
        "Teknologmössa 54, vit + blått överdrag 1350,00kr",
        "2 st á 675,00kr",
        "Nr:570020",
        "Teknologmössa + Tofs -1950,00kr",
        "39 á-50,00kr",
        "Nr:23026980891019",
        "Tofs 4797,00kr",
        "39 st à 123,00kr",
        "Totalt att betala 4197,00kr",
        "BELOPP SEK 4197,00",
        "Moms Netto Moms Brutto",
        "25% 3357,60kr 839,40kr 4197,00kr",
      ),
    ).toEqual([
      ["Teknologmössa 54, vit + blått överdrag", 135000],
      ["Teknologmössa + Tofs", -195000],
      ["Tofs", 479700],
    ]);
  });

  it("keeps two of the same thing on two lines", () => {
    expect(read("ICA presentkort 300,00", "ICA presentkort 300,00", "Totalt 600,00")).toEqual([
      ["ICA presentkort", 30000],
      ["ICA presentkort", 30000],
    ]);
  });

  it("reads each thing bought with its price, and leaves out the total, moms and payment", () => {
    expect(
      read(
        "ICA Kvantum Malmborgs",
        "Gouda skivad 98,90",
        "Havre formbröd 33,90",
        "Rabatt: Pesto -11,80",
        "Totalt 121,00",
        "Moms% Moms Netto Brutto",
        "12,00 12,96 108,04 121,00",
        "Kort 121,00",
      ),
    ).toEqual([
      ["Gouda skivad", 9890],
      ["Havre formbröd", 3390],
      ["Rabatt: Pesto", -1180],
    ]);
  });

  it("names a quantity line by the line above it", () => {
    expect(read("Kaffe 500g", "2 st x 49,90 99,80")).toEqual([["Kaffe 500g 2 st x 49,90", 9980]]);
  });

  it("takes the price before a VAT letter", () => {
    expect(read("Mjölk 3% 1l 15,90 A")).toEqual([["Mjölk 3% 1l", 1590]]);
  });

  it("leaves out a labelled figure, a summary of the rows", () => {
    expect(read("Dekoration 149,40", "Delsumma: 149,40", "Rabatt: -17,05")).toEqual([
      ["Dekoration", 14940],
    ]);
  });
});

describe("printedValues", () => {
  it("finds every date and every amount with öre, a time beside the date left out", () => {
    const words = receipt(
      "ICA Kvantum 2026-12-20 14:32",
      "Gouda skivad 98,90",
      "Totalt 121,00",
      "Kort 121,00",
      "Org nr 556677-8899",
    );
    const { dates, amounts } = printedValues(words);
    expect(dates.map((d) => d.value)).toEqual(["2026-12-20"]);
    expect(amounts.map((a) => a.value)).toEqual([9890, 12100, 12100]);
  });
});

describe("receiptDate", () => {
  const dateOf = (extracted: string | null, ...lines: string[]) => {
    const words = receipt(...lines);
    return receiptDate(words, printedValues(words).dates, extracted, "2025-06-01");
  };

  it("takes an unlabelled date beside a time, which the invoice reader misses", () => {
    expect(
      dateOf(null, "Ref:200234840745", "2025-04-06 08:31:34 TSI:E800", "Totalt 1 175,74"),
    ).toBe("2025-04-06");
  });

  it("passes over a date in the future or too old to be a purchase", () => {
    expect(dateOf("2089-03-07", "Betjänad av: 2089-03-07", "2025-04-05 10:13")).toBe("2025-04-05");
    expect(
      dateOf(null, "Org 2018-04-04", "Dat: 2025-04-04 Kassa: 06", "Återköp senast 2025-07-04"),
    ).toBe("2025-04-04");
  });

  it("prefers the date beside a time to a later return-by date", () => {
    expect(dateOf(null, "Datum 2025-04-04 Tid 14:47", "Sista dag för återköp 2025-05-04")).toBe(
      "2025-04-04",
    );
  });

  it("is null with no date to take", () => {
    expect(dateOf(null, "Gouda 98,90")).toBeNull();
  });
});
