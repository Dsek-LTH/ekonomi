import { describe, expect, it } from "vitest";
import { foldForSearch } from "./search";

describe("foldForSearch", () => {
  it("drops case and accents", () => {
    expect(foldForSearch("Viña")).toBe("vina");
    expect(foldForSearch("Sexmästeriet Åre Ö")).toBe("sexmasteriet are o");
    expect(foldForSearch("Crème Brûlée")).toBe("creme brulee");
    // So a query finds its word whichever of the two has the accent.
    expect(foldForSearch("Café")).toBe(foldForSearch("cafe"));
  });

  it("folds letters NFD keeps whole", () => {
    expect(foldForSearch("Smørrebrød Æble Straße")).toBe("smorrebrod aeble strasse");
  });
});
