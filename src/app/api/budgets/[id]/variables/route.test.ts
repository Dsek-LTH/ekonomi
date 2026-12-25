import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ write: vi.fn() }));

vi.mock("@/lib/budget/access", () => ({ allowBudgetWrite: async () => ({ ok: true }) }));
vi.mock("@/lib/server/current-user", () => ({}));
vi.mock("@/lib/server/db", () => {
  const budgetVariable = { findFirst: async () => null, create: h.write, update: h.write };
  const tx = { $executeRaw: async () => 0, budgetVariable };
  return {
    prisma: { ...tx, $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) },
  };
});

const { POST } = await import("./route");
const { PATCH } = await import("@/app/api/budget-variables/[id]/route");

const send = (method: string, body: unknown) =>
  new Request("http://test", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const params = { params: Promise.resolve({ id: "x" }) };

beforeEach(() => {
  h.write.mockReset();
});

describe.each([
  ["adding", () => POST(send("POST", { name: "TACK", expression: "40" }), params), 201],
  ["renaming", () => PATCH(send("PATCH", { name: "TACK" }), params), 200],
])("%s a budget variable", (_, act, ok) => {
  it("goes through", async () => {
    h.write.mockResolvedValue({ id: "v1" });
    expect((await act()).status).toBe(ok);
  });

  it("says in words that the name is taken", async () => {
    h.write.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    const res = await act();
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: "budget.variableExists" });
  });
});
