import { describe, expect, it } from "vitest";
import {
  parseSystembolagetId,
  readSystembolagetPage,
  systembolagetName,
  systembolagetProductUrl,
  systembolagetSearchUrl,
} from "./systembolaget";

describe("parseSystembolagetId", () => {
  it("takes the number straight", () => {
    expect(parseSystembolagetId("141215")).toBe("141215");
    expect(parseSystembolagetId("  141215  ")).toBe("141215");
  });

  it("reads it off a pasted product URL", () => {
    expect(
      parseSystembolagetId("https://www.systembolaget.se/produkt/ol/norrlands-guld-141215/"),
    ).toBe("141215");
    // Without the trailing slash, and without the scheme.
    expect(parseSystembolagetId("www.systembolaget.se/produkt/ol/norrlands-guld-141215")).toBe(
      "141215",
    );
  });

  it("ignores a query string or fragment the browser added", () => {
    expect(
      parseSystembolagetId(
        "https://www.systembolaget.se/produkt/ol/norrlands-guld-141215/?utm_source=99",
      ),
    ).toBe("141215");
    expect(
      parseSystembolagetId("https://www.systembolaget.se/produkt/ol/x-141215/#recension"),
    ).toBe("141215");
  });

  it("is not fooled by digits in the name", () => {
    // The article number is the last run, never the first.
    expect(parseSystembolagetId("brooklyn-1-2-3-141215")).toBe("141215");
    expect(
      parseSystembolagetId("https://www.systembolaget.se/produkt/ol/carlsberg-33cl-108512/"),
    ).toBe("108512");
  });

  it("says nothing rather than guessing", () => {
    expect(parseSystembolagetId("")).toBeNull();
    expect(parseSystembolagetId("   ")).toBeNull();
    expect(parseSystembolagetId("norrlands guld")).toBeNull();
    // Too short to be an article number, so not one.
    expect(parseSystembolagetId("ol-12")).toBeNull();
    // A barcode pasted into the wrong field.
    expect(parseSystembolagetId("7312040017072")).toBeNull();
  });
});

describe("systembolagetSearchUrl", () => {
  it("points at the article", () => {
    expect(systembolagetSearchUrl("141215")).toBe(
      "https://www.systembolaget.se/sok?textQuery=141215",
    );
  });

  it("refuses to build one from nonsense", () => {
    expect(systembolagetSearchUrl("")).toBeNull();
    expect(systembolagetSearchUrl("abc")).toBeNull();
  });
});

/** A page in the shape theirs has: the product deep in Next's data, beside unrelated objects. */
const page = (product: Record<string, unknown>) =>
  `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: {
      pageProps: { fallback: { menu: { productNumber: "1" }, '@"api","product"': product } },
    },
  })}</script></html>`;

const NORRLANDS = {
  productNumber: "141215",
  productNameBold: "Norrlands Guld",
  productNameThin: "Export",
  alcoholPercentage: 5.3,
  volume: 330,
  priceInclVat: 14.2,
  recycleFee: 1,
  categoryLevel1Id: "BEER",
  categoryLevel2: "Ljus lager",
  customCategoryTitle: "Öl, Ljus lager",
  bottleText: "Burk",
};

describe("readSystembolagetPage", () => {
  it("reads a beer as a unit", () => {
    expect(readSystembolagetPage(page(NORRLANDS), "141215")).toEqual({
      systembolagetId: "141215",
      name: "Norrlands Guld Export",
      abv: 5.3,
      volumeMl: 330,
      costPriceOre: 1420,
      depositOre: 100,
      category: "OL",
      categoryText: "Öl, Ljus lager",
      packaging: "Burk",
      kind: "UNIT",
    });
  });

  it("reads spirits as counted by level, and wine by the bottle", () => {
    const vodka = { ...NORRLANDS, productNumber: "8901", categoryLevel1Id: "SPIRITS", volume: 700 };
    expect(readSystembolagetPage(page(vodka), "8901")).toMatchObject({
      category: "SPRITDRYCK",
      kind: "VOLUME",
    });
    const wine = { ...vodka, categoryLevel1Id: "WINE" };
    expect(readSystembolagetPage(page(wine), "8901")).toMatchObject({
      category: "VIN",
      kind: "UNIT",
    });
  });

  it("tells a cider from a blanddryck one level down", () => {
    const cider = {
      ...NORRLANDS,
      categoryLevel1Id: "CIDER_AND_MIXED_DRINKS",
      categoryLevel2: "Cider",
    };
    expect(readSystembolagetPage(page(cider), "141215")).toMatchObject({
      category: "OVRIG_JASTDRYCK",
      kind: "UNIT",
    });
    // Spirit-based, but a can: counted by the unit, not by level.
    const mixed = { ...cider, categoryLevel2: "Blanddryck" };
    expect(readSystembolagetPage(page(mixed), "141215")).toMatchObject({
      category: "SPRITDRYCK",
      kind: "UNIT",
    });
  });

  it("leaves a category we do not file for a person to pick", () => {
    const free = { ...NORRLANDS, categoryLevel1Id: "ALCOHOL_FREE", categoryLevel2: "Öl" };
    expect(readSystembolagetPage(page(free), "141215")).toMatchObject({
      category: null,
      kind: "UNIT",
    });
  });

  it("takes only the product with the number asked for", () => {
    expect(readSystembolagetPage(page(NORRLANDS), "999999")).toBeNull();
  });

  it("is null for a page without the data", () => {
    expect(readSystembolagetPage("<html>Sidan hittades inte</html>", "141215")).toBeNull();
    expect(
      readSystembolagetPage('<script id="__NEXT_DATA__">{not json</script>', "141215"),
    ).toBeNull();
  });

  it("leaves out what the page does not state", () => {
    const bare = { productNumber: "141215", productNameBold: "X", alcoholPercentage: null };
    expect(readSystembolagetPage(page(bare), "141215")).toMatchObject({
      name: "X",
      abv: null,
      volumeMl: null,
      costPriceOre: null,
    });
  });
});

describe("systembolagetProductUrl", () => {
  it("builds the page from the number alone", () => {
    expect(systembolagetProductUrl("141215")).toBe(
      "https://www.systembolaget.se/produkt/dryck/141215/",
    );
    expect(systembolagetProductUrl("abc")).toBeNull();
  });
});

describe("systembolagetName", () => {
  const can = {
    name: "Norrlands Guld Export",
    volumeMl: 330,
    packaging: "Burk",
    kind: "UNIT" as const,
  };

  it("tells a can from a glass bottle of the same beer", () => {
    expect(systembolagetName(can)).toBe("Norrlands Guld Export 33 cl burk");
    expect(systembolagetName({ ...can, packaging: "Flaska" })).toBe(
      "Norrlands Guld Export 33 cl flaska",
    );
  });

  it("writes a part centilitre with a comma", () => {
    expect(systembolagetName({ ...can, name: "Brooklyn Lager", volumeMl: 355 })).toBe(
      "Brooklyn Lager 35,5 cl burk",
    );
  });

  it("leaves a spirit at its size, and names what wine comes in", () => {
    const vodka = {
      name: "Absolut Pears",
      volumeMl: 700,
      packaging: "Flaska",
      kind: "VOLUME" as const,
    };
    expect(systembolagetName(vodka)).toBe("Absolut Pears 70 cl");
    expect(
      systembolagetName({
        name: "Husets vin",
        volumeMl: 3000,
        packaging: "Bag-in-box",
        kind: "UNIT",
      }),
    ).toBe("Husets vin 300 cl bag-in-box");
    expect(
      systembolagetName({
        name: "Santa Helena Merlot",
        volumeMl: 750,
        packaging: "Flaska",
        kind: "UNIT",
      }),
    ).toBe("Santa Helena Merlot 75 cl flaska");
  });

  it("is the bare name when size and packaging are not stated", () => {
    expect(systembolagetName({ ...can, volumeMl: null, packaging: "" })).toBe(
      "Norrlands Guld Export",
    );
  });
});
