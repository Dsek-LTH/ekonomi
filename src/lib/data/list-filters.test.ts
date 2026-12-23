import { describe, expect, it } from "vitest";

// The utlägg and levfaktura lists' filters and search, as the where clauses the database is asked. Pinned:
//   the search     a voucher number and an amount are read out of what is typed, and nothing else is
//   the filters    an amount range is öre, several picks in one dropdown are OR-ed, different dropdowns AND-ed
//   kontering      an utlägg's cost centre counts on its split or its voucher, a levfaktura's account on either too
// Prisma's types hold the relation names to the schema; this holds what each filter means.

import {
  expenseFilterWhere,
  expenseSearchExtras,
  invoiceFilterWhere,
  invoiceSearchExtras,
  searchedAmount,
  searchedVoucher,
} from "./list-filters";
import { parseListQuery } from "./list-query";

const query = (sp: Record<string, string>) => parseListQuery(sp);

describe("searchedAmount", () => {
  it.each([
    ["642", 64200],
    ["642,50", 64250],
    ["642.5", 64250],
    ["1 250", 125000],
    ["1250 kr", 125000],
    [" 12 kr ", 1200],
  ])("reads %o as %i öre", (typed, ore) => {
    expect(searchedAmount(typed)).toBe(ore);
  });

  it.each(["kaffe", "A-486", "12,345", "1 25", "-5", "", "12kr50"])(
    "is no amount in %o",
    (typed) => {
      expect(searchedAmount(typed)).toBeNull();
    },
  );
});

describe("searchedVoucher", () => {
  it.each([
    ["A-486", { series: "A", number: 486 }],
    ["a486", { series: "A", number: 486 }],
    ["A 486", { series: "A", number: 486 }],
    ["486", { series: undefined, number: 486 }],
  ])("reads %o", (typed, voucher) => {
    expect(searchedVoucher(typed)).toEqual(voucher);
  });

  it.each(["AB-1", "kaffe", "A-", "486 kr", ""])("is no voucher in %o", (typed) => {
    expect(searchedVoucher(typed)).toBeNull();
  });
});

describe("expenseSearchExtras", () => {
  it("finds a voucher by series and number", () => {
    expect(expenseSearchExtras("A-486")).toEqual([
      { verification: { is: { fortnoxNumber: 486, fortnoxSeries: "A" } } },
    ]);
  });

  it("reads a bare number as a voucher in any series and as an amount", () => {
    expect(expenseSearchExtras("486")).toEqual([
      { verification: { is: { fortnoxNumber: 486 } } },
      { grossAmount: 48600 },
    ]);
  });

  it("adds nothing for words", () => {
    expect(expenseSearchExtras("kaffe")).toEqual([]);
  });
});

describe("invoiceSearchExtras", () => {
  it("finds an amount", () => {
    expect(invoiceSearchExtras("1 250,00")).toEqual([{ amount: 125000 }]);
  });

  it("adds nothing for words", () => {
    expect(invoiceSearchExtras("Systembolaget")).toEqual([]);
  });
});

describe("expenseFilterWhere", () => {
  it("narrows nothing with no filter on", () => {
    expect(expenseFilterWhere(query({ q: "kaffe", tab: "all" }))).toEqual([]);
  });

  it("asks an amount range in öre, either end open", () => {
    expect(expenseFilterWhere(query({ min: "100", max: "250.5" }))).toEqual([
      { grossAmount: { gte: 10000, lte: 25050 } },
    ]);
    expect(expenseFilterWhere(query({ max: "50" }))).toEqual([{ grossAmount: { lte: 5000 } }]);
  });

  it("finds a cost centre on the split or on the voucher, any of those picked", () => {
    const code = { code: { in: ["SKT01", "NÄRU"] } };
    expect(expenseFilterWhere(query({ picks: "kst:SKT01,kst:NÄRU" }))).toEqual([
      {
        OR: [
          { allocations: { some: { costCenter: code } } },
          { verification: { is: { lines: { some: { costCenter: code } } } } },
        ],
      },
    ]);
  });

  it("asks an account and a project of the voucher, each its own condition", () => {
    expect(expenseFilterWhere(query({ picks: "konto:4010,proj:12,konto:5460" }))).toEqual([
      { verification: { is: { lines: { some: { account: { in: ["4010", "5460"] } } } } } },
      { verification: { is: { lines: { some: { project: { in: ["12"] } } } } } },
    ]);
  });

  it("ands the amount and every dropdown together", () => {
    const where = expenseFilterWhere(query({ min: "10", picks: "kst:A,konto:4010,proj:1" }));
    expect(where).toHaveLength(4);
  });
});

describe("invoiceFilterWhere", () => {
  it("asks an amount range of the invoice's amount", () => {
    expect(invoiceFilterWhere(query({ min: "1000" }))).toEqual([{ amount: { gte: 100000 } }]);
  });

  it("finds a cost centre on the split or on a voucher line, which names it by code", () => {
    expect(invoiceFilterWhere(query({ picks: "kst:SKT01" }))).toEqual([
      {
        OR: [
          { allocations: { some: { costCenter: { code: { in: ["SKT01"] } } } } },
          { lines: { some: { costCenterCode: { in: ["SKT01"] } } } },
        ],
      },
    ]);
  });

  it("finds an account and a project on the split or the lines", () => {
    expect(invoiceFilterWhere(query({ picks: "konto:4010,proj:12" }))).toEqual([
      {
        OR: [
          { allocations: { some: { account: { in: ["4010"] } } } },
          { lines: { some: { account: { in: ["4010"] } } } },
        ],
      },
      {
        OR: [
          { allocations: { some: { project: { in: ["12"] } } } },
          { lines: { some: { project: { in: ["12"] } } } },
        ],
      },
    ]);
  });
});
