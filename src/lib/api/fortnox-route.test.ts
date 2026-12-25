import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { FortnoxError } = vi.hoisted(() => ({
  FortnoxError: class extends Error {
    constructor(
      message: string,
      readonly status?: number,
    ) {
      super(message);
    }
  },
}));

vi.mock("@/lib/fortnox", () => ({
  FortnoxError,
  getConnection: async () => null,
  getServiceToken: async () => "",
}));
vi.mock("@/lib/api/guard", async () => {
  const { NextResponse } = await import("next/server");
  return {
    fail: (status: number, error: string) => NextResponse.json({ error }, { status }),
    gate: async () => ({ ok: false }),
  };
});

const { fortnoxFailure } = await import("./fortnox-route");

const log = vi.spyOn(console, "error");
beforeEach(() => {
  log.mockReset().mockImplementation(() => {});
});
afterEach(() => {
  log.mockReset();
});

describe("fortnoxFailure", () => {
  it("logs a failure that is not Fortnox's own, and does not show its text", async () => {
    const e = new Error("database down");
    const res = fortnoxFailure(e);
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ error: "fortnox.syncFailed" });
    expect(log).toHaveBeenCalledWith(expect.any(String), e);
  });

  it("does not log what Fortnox answered, which the reader is shown", () => {
    expect(fortnoxFailure(new FortnoxError("Ogiltigt konto", 400)).status).toBe(400);
    expect(log).not.toHaveBeenCalled();
  });
});
