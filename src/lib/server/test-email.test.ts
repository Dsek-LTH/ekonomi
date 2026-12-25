import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ own: null as unknown, waiting: [] as unknown[], create: vi.fn() }));

vi.mock("@/lib/server/db", () => ({
  prisma: {
    expense: { findMany: async () => h.waiting, findFirst: async () => h.own },
    outboundEmail: { create: h.create },
  },
}));
vi.mock("@/lib/server/notify", () => ({
  attesterFinder: async () => async () => ["u1"],
  holdersOf: async () => [],
}));
vi.mock("@/lib/server/weekly-digest", () => ({ digestFor: async () => null }));
vi.mock("@/lib/server/current-user", () => ({ loadUser: async () => null }));
vi.mock("@/lib/data/supplier-invoices", () => ({}));

const { sendTestEmail } = await import("./test-email");

const expense = {
  id: "e1",
  reference: "DEK26-0001",
  title: "Kaffe",
  grossAmount: 5000,
  purchaseDate: new Date("2026-10-01"),
  paymentType: "REIMBURSEMENT",
  status: "DRAFT",
  submitterId: "u1",
  submitter: { name: "Maja" },
  allocations: [],
  events: [],
};
const send = () =>
  sendTestEmail("EXPENSE_REMINDER", { id: "u1", name: "Maja" }, { id: "u2", name: "Kassören" });

beforeEach(() => {
  h.own = null;
  h.waiting = [];
  h.create.mockReset().mockResolvedValue({ id: "m1", subject: "s" });
});

it("sends a reminder about the member's own utlägg, marked as a test", async () => {
  h.own = expense;
  expect((await send()).ok).toBe(true);
  const { data } = h.create.mock.calls[0][0];
  expect(data.kind).toBe("EXPENSE_REMINDER");
  expect(data.subject).toMatch(/Test/);
  expect(data.text).toContain("Kassören");
});

it("rather sends one about an utlägg waiting for their attest", async () => {
  h.own = expense;
  h.waiting = [{ ...expense, id: "e2", submitterId: "u3", status: "PENDING_APPROVAL" }];
  await send();
  expect(h.create.mock.calls[0][0].data.text).toContain("/expenses/e2");
});

it("says so when there is no utlägg to build it on", async () => {
  expect(await send()).toEqual({ ok: false, error: "noExpense" });
  expect(h.create).not.toHaveBeenCalled();
});
