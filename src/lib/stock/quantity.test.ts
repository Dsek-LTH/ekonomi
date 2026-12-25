import { describe, expect, it } from "vitest";
import { evaluate } from "@/lib/domain/arithmetic";
import { countOf, isExpression, isQuantityInput, quantity } from "./quantity";

describe("evaluate", () => {
  it("reads a plain number", () => {
    expect(evaluate("240")).toBe(240);
  });

  it("does the arithmetic of a delivery", () => {
    expect(evaluate("24*10+30")).toBe(270);
  });

  it("keeps the usual precedence", () => {
    expect(evaluate("2+3*4")).toBe(14);
    expect(evaluate("(2+3)*4")).toBe(20);
  });

  it("handles the four operators", () => {
    expect(evaluate("100-8")).toBe(92);
    expect(evaluate("96/4")).toBe(24);
  });

  it("ignores spaces and takes a comma as a decimal point", () => {
    // A Swedish keyboard and a Swedish habit.
    expect(evaluate(" 24 * 3 ")).toBe(72);
    expect(evaluate("1,5*4")).toBe(6);
  });

  it("reads a leading sign as part of the number", () => {
    expect(evaluate("-4")).toBe(-4);
    expect(evaluate("+4")).toBe(4);
  });

  it("has no answer for something half typed", () => {
    expect(evaluate("24*")).toBeNull();
    expect(evaluate("(24")).toBeNull();
    expect(evaluate("")).toBeNull();
    expect(evaluate("+")).toBeNull();
    expect(evaluate(".")).toBeNull();
  });

  it("refuses anything only partly read", () => {
    expect(evaluate("4)")).toBeNull();
    expect(evaluate("24*3)")).toBeNull();
  });

  it("closes a gap in a number rather than reading two", () => {
    expect(evaluate("4 4")).toBe(44);
  });

  it("has no answer for division by nothing", () => {
    // Infinity would sail through every comparison as false.
    expect(evaluate("24/0")).toBeNull();
  });

  it("does not run what it is given", () => {
    expect(evaluate("alert(1)")).toBeNull();
    expect(evaluate("1;2")).toBeNull();
    expect(evaluate("process.exit")).toBeNull();
  });
});

describe("isQuantityInput", () => {
  it("accepts the characters a sum is made of", () => {
    expect(isQuantityInput("24*10+30")).toBe(true);
    expect(isQuantityInput("(1,5)")).toBe(true);
    expect(isQuantityInput("")).toBe(true);
  });

  it("refuses letters as they are typed", () => {
    expect(isQuantityInput("24a")).toBe(false);
    expect(isQuantityInput("abc")).toBe(false);
  });
});

describe("quantity", () => {
  it("gives back the sum, rounded to a whole thing", () => {
    // Half a can is not a quantity.
    expect(quantity("24*10+30")).toEqual({ value: 270, ok: true, capped: false });
    expect(quantity("1,5")).toEqual({ value: 2, ok: true, capped: false });
  });

  it("holds at nothing rather than going negative", () => {
    // You cannot take a negative number of bottles off a shelf.
    expect(quantity("-5")).toEqual({ value: 0, ok: true, capped: false });
    expect(quantity("4-10")).toEqual({ value: 0, ok: true, capped: false });
  });

  it("holds at what there is, and says it did", () => {
    expect(quantity("30", 22)).toEqual({ value: 22, ok: true, capped: true });
    expect(quantity("22", 22)).toEqual({ value: 22, ok: true, capped: false });
    expect(quantity("24*2", 22)).toEqual({ value: 22, ok: true, capped: true });
  });

  it("counts nothing for text that does not add up", () => {
    expect(quantity("24*")).toEqual({ value: 0, ok: false, capped: false });
    expect(quantity("")).toEqual({ value: 0, ok: false, capped: false });
  });

  it("takes a ceiling of nothing as nothing", () => {
    // A rung with no bottles on it: anything typed there comes to zero.
    expect(quantity("5", 0)).toEqual({ value: 0, ok: true, capped: true });
  });
});

describe("isExpression", () => {
  it("knows a sum from a figure", () => {
    expect(isExpression("24*10+30")).toBe(true);
    expect(isExpression("(4)")).toBe(true);
    expect(isExpression("240")).toBe(false);
    expect(isExpression(" 240 ")).toBe(false);
    expect(isExpression("")).toBe(false);
  });

  it("counts a signed number as one, because it is", () => {
    expect(isExpression("-5")).toBe(true);
  });
});

describe("countOf", () => {
  it("reads a figure or a sum, and zero as zero", () => {
    expect(countOf("12")).toBe(12);
    expect(countOf("24*2+3")).toBe(51);
    expect(countOf("0")).toBe(0);
  });

  it("does not take an empty, half-typed or negative box for zero", () => {
    for (const text of [undefined, "", "  ", "12+", "(3", "-4"]) expect(countOf(text)).toBeNull();
  });
});
