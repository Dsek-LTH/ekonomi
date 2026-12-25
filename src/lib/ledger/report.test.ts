import { beforeEach, describe, expect, it, vi } from "vitest";

// The resultat- and balansrapport: signs, sums, and which figures are absent rather than zero.

type Row = [
  account: string,
  costCenter: string | null,
  date: string,
  debit: number,
  credit: number,
];
type Balance = [account: string, costCenter: string, opening: number];
const h = vi.hoisted(() => ({ rows: [] as unknown[], balances: [] as unknown[] }));

vi.mock("@/lib/server/db", () => ({
  prisma: {
    ledgerRow: {
      groupBy: async ({ where }: { where: { date: { gte: Date; lte: Date } } }) => {
        const sums = new Map<string, { _sum: { debit: number; credit: number } }>();
        for (const [account, costCenterCode, d, debit, credit] of h.rows as Row[]) {
          if (new Date(d) < where.date.gte || new Date(d) > where.date.lte) continue;
          const key = `${account}|${costCenterCode}`;
          const sum = sums.get(key)?._sum ?? { debit: 0, credit: 0 };
          sums.set(key, {
            ...{ account, accountName: `Konto ${account}`, costCenterCode, costCenterName: null },
            _sum: { debit: sum.debit + debit, credit: sum.credit + credit },
          });
        }
        return [...sums.values()];
      },
    },
    ledgerAccountBalance: {
      findMany: async () =>
        (h.balances as Balance[]).map(([account, costCenterCode, opening]) => ({
          account,
          accountName: `Konto ${account}`,
          costCenterCode,
          opening,
        })),
    },
    costCenter: { findMany: async () => [{ code: "SEX01", name: "Sexmästeriet" }] },
  },
}));

const { getLedgerReport } = await import("./report");

const day = (s: string) => new Date(s);
const report = (over: Partial<Parameters<typeof getLedgerReport>[0]> = {}) =>
  getLedgerReport({
    financialYear: 1,
    kind: "RESULT",
    from: day("2026-03-01"),
    to: day("2026-03-31"),
    yearStart: day("2026-01-01"),
    group: "SUMMED",
    ...over,
  });

beforeEach(() => {
  h.rows = [
    ["3001", "SEX01", "2026-03-05", 0, 100000],
    ["4000", "SEX01", "2026-03-06", 30000, 0],
    ["4000", null, "2026-03-07", 5000, 0],
    ["3001", "SEX01", "2026-01-10", 0, 20000],
    ["1930", null, "2026-03-05", 65000, 0],
    ["1930", null, "2026-02-05", 1000, 0],
  ] satisfies Row[];
  h.balances = [
    ["1930", "", 50000],
    ["2010", "", -50000],
    ["2010", "SEX01", -20000],
  ] satisfies Balance[];
});

describe("the resultatrapport", () => {
  it("shows income positive and costs negative, with the year so far beside the period", async () => {
    const r = await report();
    expect(r).toMatchObject({ total: 650, accumulated: 850, opening: null, closing: null });
    expect(r.groups[0].sections.map((s) => [s.key, s.total, s.accumulated])).toEqual([
      ["intakter", 1000, 1200],
      ["varor", -350, -350],
    ]);
  });

  it("names each cost centre and puts the rows without one last", async () => {
    const r = await report({ group: "SPECIFIED" });
    expect(r.groups.map((g) => [g.costCenterCode, g.costCenterName, g.total])).toEqual([
      ["SEX01", "Sexmästeriet", 700],
      [null, null, -50],
    ]);
  });

  it("keeps to the cost centres asked for", async () => {
    expect((await report({ costCenterCodes: ["SEX01"] })).total).toBe(700);
  });

  it("leaves a comparison absent when not asked for, and per section where it says nothing", async () => {
    const without = await report();
    expect([without.comparison, without.groups[0].comparison]).toEqual([null, null]);
    const r = await report({ comparison: new Map([["4000|SEX01", 40000]]) });
    expect(r.comparison).toBe(-400);
    expect(r.groups[0].sections.map((s) => s.comparison)).toEqual([null, -400]);
  });

  it("is no report when nothing is booked", async () => {
    h.rows = [];
    expect((await report()).groups).toEqual([]);
  });
});

describe("the balansrapport", () => {
  it("carries the opening balance and earlier months into the period, signs as booked", async () => {
    const r = await report({ kind: "BALANCE" });
    const [assets, equity] = r.groups[0].sections;
    expect(assets).toMatchObject({ key: "omsattning", opening: 510, total: 650, closing: 1160 });
    expect(equity).toMatchObject({ key: "egetkapital", opening: -500, total: 0, closing: -500 });
    expect(r).toMatchObject({ opening: 10, closing: 660, accumulated: null });
  });

  it("puts what the split by cost centre does not cover on no cost centre", async () => {
    const r = await report({ kind: "BALANCE", group: "SPECIFIED" });
    expect(r.groups.map((g) => [g.costCenterCode, g.opening])).toEqual([
      ["SEX01", -200],
      [null, 210],
    ]);
  });
});
