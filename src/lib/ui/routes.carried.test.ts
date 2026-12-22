import { describe, expect, it } from "vitest";
import { carriedSection } from "./routes";

const ROUTES = [
  "/dashboard",
  "/expenses",
  "/approvals",
  "/bookkeeping",
  "/stock",
  "/stock/events",
  "/invoices",
  "/inbox",
];

describe("carriedSection", () => {
  it("lights a nav route as itself, whatever came before", () => {
    expect(carriedSection("/expenses", "/approvals", ROUTES)).toBe("/expenses");
    expect(carriedSection("/approvals", "/expenses", ROUTES)).toBe("/approvals");
  });

  it("keeps the section an utlägg was opened from", () => {
    expect(carriedSection("/expenses/abc", "/approvals", ROUTES)).toBe("/approvals");
    expect(carriedSection("/expenses/abc/book", "/bookkeeping", ROUTES)).toBe("/bookkeeping");
  });

  it("drops a subsection once the page leaves it", () => {
    expect(carriedSection("/stock/events/abc", "/stock/events", ROUTES)).toBe("/stock/events");
    expect(carriedSection("/stock/abc", "/stock/events", ROUTES)).toBe("/stock");
  });

  it("keeps the Inkorg lit on a new invoice made from it", () => {
    expect(carriedSection("/invoices/new", "/inbox", ROUTES)).toBe("/inbox");
  });

  it("falls back to the URL with nothing before it", () => {
    expect(carriedSection("/expenses/abc", null, ROUTES)).toBe("/expenses");
  });

  it("is unaffected by a query or a trailing slash on a nav route", () => {
    expect(carriedSection("/expenses/", "/approvals", ROUTES)).toBe("/expenses");
  });
});
