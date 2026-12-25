import { beforeEach, describe, expect, it, vi } from "vitest";

// Who is asked to attest an utlägg, and so who gets the mail about it.

const h = vi.hoisted(() => ({ holdersOf: vi.fn(async () => ["treasurer", "chair"]) }));

vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/server/db", () => ({ prisma: {} }));
vi.mock("@/lib/server/mail", () => ({}));
vi.mock("@/lib/server/access", () => ({ holdersOf: h.holdersOf }));
vi.mock("@/lib/server/result-units", () => ({
  getPrefixes: async () => [],
  getResultUnitOwners: async () => [
    { id: "ada", resultUnits: ["Sexmästeriet"] },
    { id: "bo", resultUnits: ["Sexmästeriet", "Caféutskottet"] },
    { id: "cia", resultUnits: ["Infoutskottet"] },
  ],
  resultUnitNameForCode: (code: string) =>
    ({ SEX: "Sexmästeriet", CAF: "Caféutskottet", INF: "Infoutskottet", TOM: "Medaljkommittén" })[
      code.slice(0, 3)
    ] ?? null,
}));

const { attesterFinder, attestersOf } = await import("./notify");
const on = (...codes: string[]) => codes.map((costCenterCode) => ({ costCenterCode }));

beforeEach(() => {
  h.holdersOf.mockClear();
});

describe("who is asked to attest", () => {
  it("is every resultatansvarig of the units, once each", async () => {
    expect(await attestersOf(on("SEX01", "CAF01"), "member")).toEqual(["ada", "bo"]);
    expect(h.holdersOf).not.toHaveBeenCalled();
  });

  it("is never the submitter", async () => {
    expect(await attestersOf(on("SEX01"), "ada")).toEqual(["bo"]);
  });

  it("falls to the admins when the submitter is the unit's only one", async () => {
    expect(await attestersOf(on("INF01"), "cia")).toEqual(["treasurer", "chair"]);
  });

  it("falls to the admins outside every unit, or where nobody answers for one", async () => {
    expect(await attestersOf(on("XXX01"), "treasurer")).toEqual(["chair"]);
    expect(await attestersOf(on("TOM01", "CAF01"), "member")).toEqual(["bo", "treasurer", "chair"]);
  });

  it("asks for the admins once for many utlägg", async () => {
    const find = await attesterFinder();
    await find(on("XXX01"), "a");
    await find(on("XXX02"), "b");
    expect(h.holdersOf).toHaveBeenCalledTimes(1);
  });
});
