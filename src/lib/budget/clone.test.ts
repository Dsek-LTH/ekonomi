import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/lib/generated/prisma/client";

vi.mock("@/lib/server/sort-order", () => ({
  lockForAppend: async () => {},
  nextSortOrder: () => 1,
}));

import { cloneCostCenter, copyBudgetContents } from "./clone";
import { evaluate } from "./eval";
import { buildGrid, toDisplay } from "./grid";

type Line = { id: string; accountId: string; description: string; expression: string };

const OLD_COPY_ID = "0b6f2c1e-1111-4222-8333-444455556666";

const lineItem = (id: string, expression: string, sortOrder: number) => ({
  id,
  description: id,
  expression,
  quantity: null,
  unitPrice: null,
  sortOrder,
  values: {},
});
const change = (seq: number, revokedAt: Date | null) => ({
  seq,
  kind: "AVSTEG" as const,
  reason: "Dyrare lokal",
  revokedAt,
});
const accounts = [
  {
    accountCode: "5010",
    lineItems: [
      lineItem("li1", "400", 0),
      lineItem("li2", "=@Lli1:expression*2", 1),
      lineItem(OLD_COPY_ID, "50", 2),
      lineItem("li4", `=@L${OLD_COPY_ID}:expression+1`, 3),
      lineItem("li5", "=@Lelsewhere:expression", 4),
    ],
    adjustments: [
      { amount: -123450, change: change(4, null) },
      { amount: 99900, change: change(5, new Date()) },
    ],
  },
];

/** A transaction that keeps the rows it is given. */
function fakeTx() {
  const lines: Line[] = [];
  const variables: { name: string; expression: string }[] = [];
  const tx = {
    budget: {
      findUnique: async () => ({
        variables: [{ name: "PRIS", expression: "=@Lli1:expression", sortOrder: 0 }],
        costCenters: [{ costCenterId: "cc", label: null, sortOrder: 0, accounts }],
      }),
    },
    budgetCostCenter: {
      findUnique: async () => ({ budgetId: "b", label: "Sexet", costCenter: null, accounts }),
      findFirst: async () => null,
      create: async () => ({ id: "clone" }),
      createMany: async () => {},
    },
    budgetAccount: { createMany: async () => {} },
    budgetLineItem: {
      createMany: async ({ data }: { data: Line[] }) => void lines.push(...data),
      update: async ({ where, data }: { where: { id: string }; data: Partial<Line> }) =>
        void Object.assign(
          lines.find((l) => l.id === where.id)!,
          data,
        ),
    },
    budgetVariable: {
      createMany: async ({ data }: { data: typeof variables }) => void variables.push(...data),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, lines, variables };
}

const evaluated = (lines: Line[]) =>
  evaluate(
    [],
    lines.map((l) => ({ id: l.id, accountKey: "SEX01:5010", expression: l.expression })),
  );

describe.each([
  ["a copied budget", (tx: Prisma.TransactionClient) => copyBudgetContents(tx, "b", "b2")],
  ["a cloned sheet", (tx: Prisma.TransactionClient) => cloneCostCenter(tx, "s")],
])("%s", (_name, copy) => {
  it("keeps its row references readable, pointing at its own rows", async () => {
    const { tx, lines } = fakeTx();
    await copy(tx);
    const [first, second, third, fourth, fifth] = lines;
    const result = evaluated(lines);
    expect(second.expression).toBe(`=@L${first.id}:expression*2`);
    expect(result.lineItems.get(second.id)).toBe(80000);
    expect(fourth.expression).toBe(`=@L${third.id}:expression+1`);
    expect(result.lineItems.get(fourth.id)).toBe(5100);
    // A row that was not copied is still pointed at where it is.
    expect(fifth.expression).toBe("=@Lelsewhere:expression");
    expect(result.badLineItems).toEqual([fifth.id]);

    const grid = buildGrid([
      { code: "SEX01", accounts: [{ id: "a", accountCode: "5010", lineItems: lines }] },
    ]);
    expect(toDisplay(second.expression, "SEX01", grid)).toMatch(/^=#\d+\*2$/);
  });

  it("writes an active redaktionell ändring in kronor and leaves a revoked one out", async () => {
    const { tx, lines } = fakeTx();
    await copy(tx);
    const baked = lines.slice(5);
    expect(baked.map((l) => l.description)).toEqual(["Avsteg #4: Dyrare lokal"]);
    expect(evaluated(lines).lineItems.get(baked[0].id)).toBe(-123450);
  });
});

it("points a copied budget's variables at the copied rows", async () => {
  const { tx, lines, variables } = fakeTx();
  await copyBudgetContents(tx, "b", "b2");
  expect(variables[0].expression).toBe(`=@L${lines[0].id}:expression`);
});
