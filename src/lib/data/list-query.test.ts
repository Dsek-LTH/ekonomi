import { describe, expect, it } from "vitest";

import {
  amountRangeFilter,
  isWholeDate,
  listQueryToSearch,
  parseListQuery,
  picksWith,
} from "./list-query";

describe("date filters survive the round trip", () => {
  // Regression: the controls wrote every keystroke to the URL while the parser dropped partial
  // dates, so the field blanked itself as you typed.
  const parse = (sp: Record<string, string>) => parseListQuery(sp);

  it("keeps a whole date", () => {
    expect(parse({ from: "2026-05-01", to: "2026-05-31" })).toMatchObject({
      from: "2026-05-01",
      to: "2026-05-31",
    });
  });

  it.each([
    "2",
    "20",
    "2026",
    "2026-0",
    "2026-05",
    "2026-05-0",
    "yesterday",
    "2026-13-40x",
    "2026-13-01",
    "2026-02-30",
  ])("drops %o, which is not a filter yet", (partial) => {
    expect(parse({ from: partial, to: partial })).toMatchObject({ from: "", to: "" });
  });

  it("agrees with isWholeDate about every one of those", () => {
    for (const v of ["2026-05-01", "2", "2026", "2026-05", "", "nonsense"]) {
      expect(isWholeDate(v)).toBe(parse({ from: v }).from === v && v !== "");
    }
  });

  it("leaves a dropped date out of the address rather than writing it empty", () => {
    const search = listQueryToSearch(parse({ from: "2026-0", q: "kaffe" }));
    expect(search).not.toContain("from");
    expect(search).toContain("q=kaffe");
  });
});

describe("amount filters", () => {
  const parse = (sp: Record<string, string>) => parseListQuery(sp);

  it("reads kronor and hands the database öre", () => {
    const q = parse({ min: "100", max: "1250.5" });
    expect(q).toMatchObject({ min: "100", max: "1250.5" });
    expect(amountRangeFilter(q)).toEqual({ gte: 10000, lte: 125050 });
  });

  it("leaves an open end open", () => {
    expect(amountRangeFilter(parse({ min: "50" }))).toEqual({ gte: 5000 });
    expect(amountRangeFilter(parse({}))).toBeUndefined();
  });

  it.each(["-5", "12,5", "1 000", "1.234", "abc", "1e3"])("drops %o", (bad) => {
    expect(parse({ min: bad }).min).toBe("");
  });

  it("writes them back to the address", () => {
    expect(listQueryToSearch(parse({ min: "10", max: "20" }))).toBe("min=10&max=20");
  });
});

describe("picksWith", () => {
  it("takes one dropdown's values out of the shared picks", () => {
    const q = parseListQuery({ picks: "kst:SKT01,konto:4010,kst:NÄRU" });
    expect(picksWith(q, "kst:")).toEqual(["SKT01", "NÄRU"]);
    expect(picksWith(q, "konto:")).toEqual(["4010"]);
    expect(picksWith(q, "proj:")).toEqual([]);
  });
});
