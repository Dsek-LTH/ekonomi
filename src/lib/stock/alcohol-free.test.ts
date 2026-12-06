import { describe, expect, it } from "vitest";
import { isAlcoholFreeAbv, looksAlcoholFree } from "./alcohol-free";

describe("alcohol-free", () => {
  it("is at most 2.25 %", () => {
    expect(isAlcoholFreeAbv(0)).toBe(true);
    expect(isAlcoholFreeAbv(2.25)).toBe(true);
    expect(isAlcoholFreeAbv(2.3)).toBe(false);
    expect(isAlcoholFreeAbv(null)).toBe(false);
  });

  it("reads it from a receipt line's name, misread or not", () => {
    for (const name of [
      "Leffe Blonde Non Alcoholic brk 330",
      "Leffe Blonde Non Atcoholtc brk 330",
      "M Drink in the Snow non a alc brk 330",
      "Tapdance Watermel Nn Alc brk 330ml",
      "Gallpette Non-A1c 330 1",
      "Hopple X-mas Alkfri brk 250",
      "Lättöl 2,1% 330 ml",
      "Pistonhead Alcohol Free 0,0% 330",
    ]) {
      expect(looksAlcoholFree(name), name).toBe(true);
    }
    for (const name of [
      "Norrlands Guld 5,3% 330",
      "Jinyu Junmai Ginjo 300ml",
      "Nonnas Limoncello 30%",
      "Beefeater London Dry Gin 40% 700 ml",
    ]) {
      expect(looksAlcoholFree(name), name).toBe(false);
    }
  });
});
