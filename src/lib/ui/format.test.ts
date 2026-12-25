import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { formatDate, formatDateTime } from "./format";

// The server runs in UTC and the reader's browser does not. Both must write the same text.
beforeAll(() => {
  vi.stubEnv("TZ", "UTC");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

describe("dates are written as they are in Sweden, whatever the machine's time zone", () => {
  it("in summer, two hours ahead of UTC", () => {
    expect(formatDate("2026-06-30T22:30:00Z")).toBe("1 juli 2026");
    expect(formatDateTime("2026-06-30T22:30:00Z")).toBe("1 juli 2026 00:30");
  });

  it("in winter, one hour ahead", () => {
    expect(formatDate("2026-12-31T23:30:00Z")).toBe("1 jan. 2027");
    expect(formatDateTime("2026-12-31T23:30:00Z")).toBe("1 jan. 2027 00:30");
  });

  it("keeps the day of a date with no time", () => {
    expect(formatDate("2026-07-01")).toBe("1 juli 2026");
    expect(formatDate("2026-01-01")).toBe("1 jan. 2026");
  });
});
