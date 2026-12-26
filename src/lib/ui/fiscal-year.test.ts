import { describe, expect, it } from "vitest";

import { fiscalYearApplies, fiscalYearLabel, inFiscalYear, outsideFiscalYear } from "./fiscal-year";

const y2025 = { id: 1, fromDate: "2025-01-01", toDate: "2025-12-31" };

describe("fiscalYearApplies", () => {
  it("applies to every list with a date, and to the Inkorg, which makes dated invoices", () => {
    for (const path of [
      "/dashboard",
      "/expenses",
      "/bank",
      "/invoices",
      "/inbox",
      "/income",
      "/budget",
      "/ledger",
      "/closing",
    ]) {
      expect(fiscalYearApplies(path), path).toBe(true);
    }
  });

  it("applies to the stock sheets that open an utlägg", () => {
    expect(fiscalYearApplies("/stock/alcohol/delivery")).toBe(true);
    expect(fiscalYearApplies("/stock/alcohol/return")).toBe(true);
    expect(fiscalYearApplies("/stock/alcohol/history")).toBe(false);
  });

  it("does not apply to pages outside the books", () => {
    expect(fiscalYearApplies("/stock")).toBe(false);
    expect(fiscalYearApplies("/faq")).toBe(false);
  });
});

describe("inFiscalYear", () => {
  it("holds both ends of the year", () => {
    expect(inFiscalYear(y2025, "2025-01-01")).toBe(true);
    expect(inFiscalYear(y2025, "2025-12-31T23:00:00.000Z")).toBe(true);
  });

  it("holds nothing outside it, or undated", () => {
    expect(inFiscalYear(y2025, "2026-01-01")).toBe(false);
    expect(inFiscalYear(y2025, null)).toBe(false);
  });
});

describe("outsideFiscalYear", () => {
  it("is a whole date that falls outside the year", () => {
    expect(outsideFiscalYear(y2025, "2026-01-01")).toBe(true);
    expect(outsideFiscalYear(y2025, "2025-06-30")).toBe(false);
  });

  it("is never a half-typed date, an empty one, or one without a year", () => {
    expect(outsideFiscalYear(y2025, "2026")).toBe(false);
    expect(outsideFiscalYear(y2025, "")).toBe(false);
    expect(outsideFiscalYear(null, "2026-01-01")).toBe(false);
  });
});

describe("fiscalYearLabel", () => {
  it("is the year, or both halves of a broken one", () => {
    expect(fiscalYearLabel(y2025)).toBe("2025");
    expect(fiscalYearLabel({ id: 2, fromDate: "2025-07-01", toDate: "2026-06-30" })).toBe(
      "2025/26",
    );
  });
});
