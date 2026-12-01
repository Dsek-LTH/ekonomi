import { describe, expect, it } from "vitest";
import { foldForSearch, searchMatches } from "./search";

describe("foldForSearch", () => {
  it("drops case and accents", () => {
    expect(foldForSearch("Viña")).toBe("vina");
    expect(foldForSearch("Sexmästeriet Åre Ö")).toBe("sexmasteriet are o");
    expect(foldForSearch("Crème Brûlée")).toBe("creme brulee");
  });

  it("folds letters NFD keeps whole", () => {
    expect(foldForSearch("Smørrebrød Æble Straße")).toBe("smorrebrod aeble strasse");
  });
});

describe("searchMatches", () => {
  it("matches either way round", () => {
    expect(searchMatches("Viña Tarapacá", "vina")).toBe(true);
    expect(searchMatches("Cafe", "café")).toBe(true);
    expect(searchMatches("Viña", "vinb")).toBe(false);
  });

  it("treats an empty query and missing text sensibly", () => {
    expect(searchMatches("anything", "  ")).toBe(true);
    expect(searchMatches(null, "a")).toBe(false);
  });
});
