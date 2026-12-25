import { describe, expect, it } from "vitest";
import {
  foldName,
  matchLine,
  oreOf,
  parseReceipt,
  type MatchableProduct,
  type Receipt,
} from "./receipt";

// Shaped on real receipts, with the order numbers made up and no card or payment lines.
const WEB = `Försäljningskvitto

Beställningsdatum                 2026-09-27 00:45                       Systembolaget AB
Leveransdatum                     2026-10-09                             556059-9473
Beställningsnummer                E10000001
Kvittonummer                      C-1000001

Vara                                                             Antal           Pris          Totalt
Schöfferhofer Weizen 5% brk 330                                    48           14,90          715,20
Burk (330 ml), Pant                                                              2,00           96,00
Franziskaner Hefe-Weissbier 5% 500                                 40           25,90        1 036,00
Flaska (500 ml)
Pearlicious Cider 4,5% 500ml                                       40           19,90          796,00
Returglas (500 ml), Pant                                                         3,00          120,00
Tomback, 15-buteljs                                                 2           28,00           56,00
(0 ml)
Avgift                                                                                           0,00
 Totalsumma                                                                                  2 819,20


Moms %                    Moms kr                    Netto                   Brutto
25,00 %                   563,84                     2 255,36                2 819,20

Betalning
Betalt förskott (SEK)                              2 819,20
`;

const TILL = `Systembolaget
Traktorvägen 4
226 60 LUND
OrgNr: 556059-9473
Butik: 1253 Kassa: 04 Nr: 3266
Datum: 2026-09-17 Tid: 14:56
Local Trop Hard Selt Org4,5% brk330
107035 24 * 20,90 501,60
+ Pant 2.0 24 * 2,00 48,00
Smirnoff Ice 4% 275ml
173102 24 * 23,90 573,60
Antal varor 48 st
Total 1 123,20 kr
Moms% Moms Netto Totalt
25,00 224,64 898,56 1123,20
Totalt 224,64 898,56 1123,20
`;

const TILL_RETURN = `Systembolaget
Datum: 2026-11-03 Tid: 13:34
Retur
(Vanlig retur)
Garage Hard Lemon 4% 275ml
8886503 15 * 21,90 -328,50
Nr: E10000001
Retur
(Vanlig retur)
Tomback, 15-buteljs
91501 -28,00
Nr: E10000001
Total -356,50 kr
`;

const REFUND = `Återbetalningskvitto

Beställningsdatum                           2026-08-13 10:34
Beställningsnummer                          E10000002
 Total                                                          −3 948,00
Moms %                         Moms kr                         Netto              Brutto
25,00 %                        −789,60                         −3 158,40          −3 948,00
`;

/** The lines with their pant come to the printed total: a misread figure anywhere shows. */
const addsUp = (r: Receipt) =>
  r.lines.reduce((sum, l) => sum + Math.abs(l.sumOre) + l.qty * l.depositOre, 0) ===
  Math.abs(r.totalOre ?? NaN);

describe("oreOf", () => {
  it("reads Swedish amounts with thousands and a minus", () => {
    expect(oreOf("1 036,00")).toBe(103600);
    expect(oreOf("-2 163,00")).toBe(-216300);
    expect(oreOf("−3 948,00")).toBe(-394800);
    expect(oreOf("14,90")).toBe(1490);
  });
});

describe("parseReceipt", () => {
  it("reads a web order: lines, pant, and the delivery date", () => {
    const r = parseReceipt(WEB);
    expect(r.kind).toBe("sale");
    expect(r.date).toBe("2026-10-09");
    // The line it was read from, to mark it on the receipt.
    expect(WEB.split("\n")[r.dateRow!]).toMatch(/^\s*Leveransdatum\s+2026-10-09/);
    expect(r.lines.map((l) => [l.name, l.qty, l.priceOre, l.depositOre, l.sumOre])).toEqual([
      ["Schöfferhofer Weizen 5% brk 330", 48, 1490, 200, 71520],
      ["Franziskaner Hefe-Weissbier 5% 500", 40, 2590, 0, 103600],
      ["Pearlicious Cider 4,5% 500ml", 40, 1990, 300, 79600],
      ["Tomback, 15-buteljs", 2, 2800, 0, 5600],
    ]);
    expect(r.lines.every((l) => l.consistent)).toBe(true);
    expect(r.totalOre).toBe(281920);
    expect(addsUp(r)).toBe(true);
  });

  it("reads a till receipt with article numbers and pant", () => {
    const r = parseReceipt(TILL);
    expect(r.kind).toBe("sale");
    expect(r.date).toBe("2026-09-17");
    expect(TILL.split("\n")[r.dateRow!]).toContain("2026-09-17");
    expect(r.lines).toMatchObject([
      {
        name: "Local Trop Hard Selt Org4,5% brk330",
        systembolagetId: "107035",
        qty: 24,
        depositOre: 200,
      },
      { name: "Smirnoff Ice 4% 275ml", systembolagetId: "173102", qty: 24, priceOre: 2390 },
    ]);
    expect(addsUp(r)).toBe(true);
  });

  it("says which lines of the text each line was read from", () => {
    // A till line is its name, its numbers and its pant (lines 6 to 8 of TILL, counted from 0).
    expect(parseReceipt(TILL).lines.map((l) => l.rows)).toEqual([
      [6, 7, 8],
      [9, 10],
    ]);
    // A web line is one line and its pant or packaging under it, blank lines counted.
    expect(
      parseReceipt(WEB)
        .lines.slice(0, 2)
        .map((l) => l.rows),
    ).toEqual([
      [8, 9],
      [10, 11],
    ]);
  });

  it("points out amounts among the products that were not read as one", () => {
    expect(parseReceipt(TILL).missed).toEqual([]);
    expect(parseReceipt(WEB).missed).toEqual([]);
    // A till line whose article number was misread: its numbers are not a product line, so they are pointed out.
    const garbled = parseReceipt(
      TILL.replace("173102 24 * 23,90 573,60", "17E1O2 24 * 23,90 573,60"),
    );
    expect(garbled.lines).toHaveLength(1);
    expect(garbled.missed).toEqual([10]);
  });

  it("reads a till line the OCR got a little wrong", () => {
    const r = parseReceipt(
      [
        "Krusovice Imperial 5%brk 500 ml",
        "152812 4 * 19.90 79,60", // a point for the comma
        "+ Pant 1.0 4 + 1,00 4.00", // a plus for the star
        "Stiegl Trouble Sleep 12% brk 330",
        "3342335 3  48,90 146,70", // no star at all
        "Lindemans Kriek 3,5% 375 ml",
        "169301 2 $ 67,90 135,80 福", // a stray mark after
        "La Desiree Chardonnay 750 ml",
        "业 632101 115,00", // a stray mark before
        "Total 481,10 kr",
      ].join("\n"),
    );
    expect(r.lines).toMatchObject([
      { systembolagetId: "152812", qty: 4, priceOre: 1990, depositOre: 100, consistent: true },
      { systembolagetId: "3342335", qty: 3, priceOre: 4890, consistent: true },
      { systembolagetId: "169301", qty: 2, priceOre: 6790, consistent: true },
      { systembolagetId: "632101", qty: 1, priceOre: 11500, consistent: true },
    ]);
    expect(addsUp(r)).toBe(true);
  });

  it("reads one of a thing with its pant, a misread number and a total cut at the edge", () => {
    const r = parseReceipt(
      [
        "Catum: 2026-07-11 Tid: 14:17", // the D read as a C
        "Fernet 37,5% 350 ml",
        "1)2 118,00",
        "All About Paloma 6,5% 250ml",
        "1334735 28,00",
        "+ Pant 2.0 2,00",
        "Antal varor 2 st",
        "otal 148,00 kr",
      ].join("\n"),
    );
    expect(r.lines).toMatchObject([
      { name: "Fernet 37,5% 350 ml", systembolagetId: undefined, qty: 1, priceOre: 11800 },
      { systembolagetId: "1334735", qty: 1, priceOre: 2800, depositOre: 200, rows: [3, 4, 5] },
    ]);
    expect(r.date).toBe("2026-07-11");
    expect(r.totalOre).toBe(14800);
    expect(addsUp(r)).toBe(true);
    expect(r.missed).toEqual([]);
  });

  it("puts sums drifted a line up on a curled photo back, and pant lines on the product above", () => {
    const r = parseReceipt(
      [
        "Datum: 2026-12-03",
        "Jinyu Junmai Ginjo 300ml 560,00",
        "244404 5* 112,00",
        "Lustgård Cider Torr 37,20",
        "184934 2*18,60 4,00",
        "+ Pant 2.0",
        "Beefeater London Dry Gin 40% 700 ml",
        "260,00",
        "3901",
        "M Drink in the Snow non a alc brk 330",
        "65,70",
        "169735 3 *21.90 6,00",
        "+ Pant 2.0 3*2,00",
        "Tapdance Watermel Nn Alc brk 330ml",
        "1192935 2* 14,90 29,80",
        "+ Pant 2.0 2*2.00 4,0",
        "Total 966,70 kr",
      ].join("\n"),
    );
    expect(r.lines.map((l) => [l.name, l.qty, l.sumOre, l.depositOre, l.consistent])).toEqual([
      ["Jinyu Junmai Ginjo 300ml", 5, 56000, 0, true],
      ["Lustgård Cider Torr", 2, 3720, 200, true],
      ["Beefeater London Dry Gin 40% 700 ml", 1, 26000, 0, true],
      ["M Drink in the Snow non a alc brk 330", 3, 6570, 200, true],
      ["Tapdance Watermel Nn Alc brk 330ml", 2, 2980, 200, true],
    ]);
    expect(r.lines[3]!.rows).toEqual([9, 10, 11, 12]);
    expect(addsUp(r)).toBe(true);
    expect(r.missed).toEqual([]);
  });

  it("moves no sum that its quantity times price does not come to", () => {
    const r = parseReceipt(
      [
        "Datum: 2026-12-03",
        "Lustgård Cider Torr 99,00",
        "184934 2*18,60 4,00",
        "Total 4,00 kr",
      ].join("\n"),
    );
    expect(r.lines[0]!.sumOre).toBe(400);
    expect(r.lines[0]!.consistent).toBe(false);
  });

  it("reads a total printed with a capital Kr", () => {
    const r = parseReceipt(
      [
        "Datum: 2024-01-24 Tid: 11:24",
        "Bonterra Chardonnay 750 ml",
        "1663201 12 * 151,00 1 812,00",
        "Antal varor 12 st",
        "Total 1 812,00 Kr",
        "Moms% Moms Netto Totalt",
        "25,00 362,40 1449,60 1812,00",
      ].join("\n"),
    );
    expect(r.totalOre).toBe(181200);
    expect(addsUp(r)).toBe(true);
    // The VAT table is under the total, so not among the products.
    expect(r.missed).toEqual([]);
  });

  it("tells a quantity from a price when a space could group thousands", () => {
    const r = parseReceipt("Fireball Cinnamon & Whisky 33% 500     10     199,00     1 990,00");
    expect(r.lines[0]).toMatchObject({
      name: "Fireball Cinnamon & Whisky 33% 500",
      qty: 10,
      priceOre: 19900,
    });
  });

  it("flags a misread line instead of trusting it", () => {
    const r = parseReceipt(TILL.replace("501,60", "901,60"));
    expect(r.lines[0]!.consistent).toBe(false);
    expect(addsUp(r)).toBe(false);
  });

  it("knows a return, single items included", () => {
    const r = parseReceipt(TILL_RETURN);
    expect(r.kind).toBe("return");
    expect(r.lines.map((l) => [l.name, l.systembolagetId, l.qty, l.sumOre])).toEqual([
      ["Garage Hard Lemon 4% 275ml", "8886503", 15, -32850],
      ["Tomback, 15-buteljs", "91501", 1, -2800],
    ]);
    expect(addsUp(r)).toBe(true);
  });

  it("finds no lines on a refund receipt", () => {
    const r = parseReceipt(REFUND);
    expect(r.kind).toBe("none");
    expect(r.lines).toEqual([]);
  });

  it("finds nothing in text that is not a receipt", () => {
    expect(parseReceipt("Hej\nDetta är ett brev").kind).toBe("none");
  });
});

describe("matchLine", () => {
  const products: MatchableProduct[] = [
    {
      id: "weizen",
      name: "Schöfferhofer Weizen 33 cl burk",
      abv: 5,
      volumeMl: 330,
      receiptNames: [],
    },
    {
      id: "hofbrau",
      name: "Hofbräu München Oktoberfestbier 50 cl flaska",
      abv: 6.3,
      volumeMl: 500,
      receiptNames: [],
    },
    {
      id: "hofbrau33",
      name: "Hofbräu München Oktoberfestbier 33 cl burk",
      abv: 6.3,
      volumeMl: 330,
      receiptNames: [],
    },
    { id: "smirnoff", name: "Smirnoff Ice", systembolagetId: "173102", receiptNames: [] },
    { id: "tomback", name: "Back för 15 flaskor", receiptNames: ["Tomback, 15-buteljs"] },
  ];
  const line = (name: string, systembolagetId?: string) =>
    ({
      name,
      systembolagetId,
      qty: 1,
      priceOre: 0,
      depositOre: 0,
      sumOre: 0,
      consistent: true,
      rows: [] as number[],
    }) as const;

  it("matches the article number first", () => {
    expect(matchLine(line("anything", "173102"), products)).toEqual({
      productId: "smirnoff",
      by: "id",
    });
  });

  it("matches a name a person matched before", () => {
    expect(matchLine(line("TOMBACK, 15-BUTELJS"), products)).toEqual({
      productId: "tomback",
      by: "known",
    });
  });

  it("guesses by name, with the size telling a can from a bottle", () => {
    expect(matchLine(line("Hofbräu Mün Oktoberfest 6,3% 500 ml"), products)).toEqual({
      productId: "hofbrau",
      by: "name",
    });
    expect(matchLine(line("Schöfferhofer Weizen 5% brk 330"), products)).toEqual({
      productId: "weizen",
      by: "name",
    });
  });

  it("leaves a stranger unmatched rather than guessing", () => {
    expect(matchLine(line("Jägermeister 35% 700 ml"), products)).toEqual({
      productId: null,
      by: null,
    });
  });

  it("refuses a name match whose strength disagrees", () => {
    expect(matchLine(line("Schöfferhofer Weizen 0,5% brk 330"), products).productId).toBeNull();
  });
});

describe("foldName", () => {
  it("drops case and accents", () => {
    expect(foldName("Hofbräu MÜN")).toBe("hofbrau mun");
  });
});
