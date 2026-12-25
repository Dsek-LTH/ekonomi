import { describe, expect, it } from "vitest";
import { onItsDay } from "./sheet-day";

const left = { occurredAt: "2026-11-02", note: "Höstsittningen", openedOn: "2026-11-02", rows: [] };

describe("onItsDay", () => {
  it("starts an empty sheet from an earlier day over on today", () => {
    expect(onItsDay(left, "2026-12-01", true)).toEqual({
      occurredAt: "2026-12-01",
      note: "",
      openedOn: "2026-12-01",
      rows: [],
    });
  });

  it("does the same for a draft from before the day was kept", () => {
    const old = { occurredAt: "2026-11-02", note: "" };
    expect(onItsDay(old, "2026-12-01", true).occurredAt).toBe("2026-12-01");
  });

  it("keeps the day of a sheet with something on it", () => {
    expect(onItsDay(left, "2026-12-01", false)).toBe(left);
  });

  it("keeps another day picked today, before anything is typed", () => {
    const picked = { ...left, occurredAt: "2026-11-30", openedOn: "2026-12-01" };
    expect(onItsDay(picked, "2026-12-01", true)).toBe(picked);
  });
});
