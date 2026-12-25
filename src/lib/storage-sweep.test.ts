import { describe, expect, it } from "vitest";
import { sweep } from "./storage-sweep";

const now = Date.parse("2026-12-24T12:00:00Z");
const file = (key: string, minutesOld = 600) => ({
  key,
  lastModified: new Date(now - minutesOld * 60_000),
});

describe("sweep", () => {
  it("keeps every file a row points at, whatever kind it is", () => {
    const keys = [
      "receipts/e1/a.pdf",
      "receipts/e1/b.pdf",
      "supplier-invoices/inbox/c.pdf",
      "expenses/e1/d.pdf",
      "income/r1/e.pdf",
      "avatars/u1/1.webp",
    ];
    const got = sweep(
      keys.map((k) => file(k)),
      keys.map((key) => ({ key })),
      now,
    );
    expect(got).toEqual({ orphans: [], recent: [], unknown: [], missing: [] });
  });

  it("finds an old file nothing points at and leaves a new one alone", () => {
    const got = sweep([file("receipts/e1/old.pdf", 61), file("receipts/e1/new.pdf", 59)], [], now);
    expect(got.orphans.map((o) => o.key)).toEqual(["receipts/e1/old.pdf"]);
    expect(got.recent.map((o) => o.key)).toEqual(["receipts/e1/new.pdf"]);
  });

  it("never calls a file of an unknown kind an orphan", () => {
    const got = sweep([file("contracts/x.pdf")], [], now);
    expect(got.orphans).toEqual([]);
    expect(got.unknown.map((o) => o.key)).toEqual(["contracts/x.pdf"]);
  });

  it("reports a row whose file is gone", () => {
    expect(sweep([], [{ key: "receipts/e1/a.pdf" }], now).missing).toEqual([
      { key: "receipts/e1/a.pdf" },
    ]);
  });
});
