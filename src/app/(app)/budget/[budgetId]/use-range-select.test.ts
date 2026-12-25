import { describe, expect, it } from "vitest";
import { amountForCopy, clampToAccount, runsOf } from "./use-range-select";

describe("amountForCopy", () => {
  it("writes öre as kronor with a decimal comma, as a spreadsheet reads it", () => {
    expect(amountForCopy(1125000)).toBe("11250,00");
    expect(amountForCopy(-4550)).toBe("-45,50");
  });

  it("leaves a cell with no value empty", () => {
    expect(amountForCopy(undefined)).toBe("");
    expect(amountForCopy(NaN)).toBe("");
  });
});

describe("runsOf", () => {
  const order = ["a", "b", "c", "d", "e"];
  const runs = (...ids: string[]) => runsOf(order, (id) => ids.includes(id));

  it("splits what is taken where a row is left out, in drawn order", () => {
    expect(runs("e", "b", "a", "d")).toEqual([
      ["a", "b"],
      ["d", "e"],
    ]);
    expect(runs("c")).toEqual([["c"]]);
  });

  it("gives one run for every row, and none for no row", () => {
    expect(runs(...order)).toEqual([order]);
    expect(runs()).toEqual([]);
  });
});

describe("clampToAccount", () => {
  // Two accounts: A holds a1-a3, B holds b1-b2, drawn one after the other.
  const order = ["a1", "a2", "a3", "b1", "b2"];
  const accountOf = (line: string) => line[0];

  it("keeps a line in the anchor's own account", () => {
    expect(clampToAccount(order, accountOf, "a1", "a3")).toBe("a3");
  });

  it("stops at the account's last line when dragged into the next account", () => {
    expect(clampToAccount(order, accountOf, "a2", "b2")).toBe("a3");
  });

  it("stops at the account's first line when dragged into the one above", () => {
    expect(clampToAccount(order, accountOf, "b2", "a1")).toBe("b1");
  });
});
