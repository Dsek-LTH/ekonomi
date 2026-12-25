import { beforeEach, describe, expect, it, vi } from "vitest";
import { isoDay } from "@/lib/domain/date";

// What an utlägg needs before it goes out for attest, and what the server says when it is missing.

const day = (offset: number) => new Date(isoDay(new Date(Date.now() + offset * 86_400_000)));

const complete = () => ({
  id: "e1",
  status: "DRAFT",
  submitterId: "member",
  reference: null as string | null,
  paymentType: "REIMBURSEMENT",
  title: "Kolsyra",
  purchaseDate: day(-3) as Date | null,
  grossAmount: 45000 as number | null,
  odometerStart: null as number | null,
  odometerEnd: null as number | null,
  journeyStops: [] as string[],
  matchedTransactionId: null as string | null,
  matchedTransaction: null as { amount: number } | null,
  deadlineWaivedAt: null as Date | null,
  receipts: [{ id: "r1" }],
  allocations: [{ id: "a1", approvedById: null, costCenter: { code: "SEX01" }, amount: 45000 }],
  submitter: {
    name: "Medlem",
    bankClearingNumber: "8327" as string | null,
    bankAccountNumber: "123",
  },
});

const h = vi.hoisted(() => ({ expense: null as unknown, update: vi.fn(), event: vi.fn() }));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "member",
  loadUser: async () => ({
    name: "Medlem",
    email: "m@dsek.se",
    studentId: "me1234dl-s",
    roles: ["ORDINARIE"],
    capabilities: [],
  }),
}));
vi.mock("@/lib/server/db", () => ({
  prisma: {
    expense: { findUnique: async () => h.expense },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ expense: { updateMany: h.update }, expenseEvent: { create: h.event } }),
  },
}));
vi.mock("@/lib/api/expense-access", () => ({ denyExpenseView: async () => null }));
vi.mock("@/lib/server/result-units", () => ({
  ownedResultUnits: async () => ({ names: [] as string[] }),
  getPrefixes: async () => [],
  resultUnitNameForCode: () => null,
}));
vi.mock("@/lib/server/notify", () => ({
  attestersOf: async () => [],
  holdersOf: async () => [],
  notify: async () => {},
  deliverSoon: () => {},
}));
vi.mock("@/lib/server/expense-reference", () => ({
  claimReference: async () => "DEK26-0042",
  withReferenceRetry: (fn: () => Promise<unknown>) => fn(),
}));
vi.mock("@/lib/mileage/store", () => ({
  getMileageRates: async () => [{ orePerKm: 2500, validFrom: "2020-01-01" }],
}));

const { POST } = await import("./route");

const submit = async (change: Partial<ReturnType<typeof complete>> = {}) => {
  h.expense = { ...complete(), ...change };
  const res = await POST(
    new Request("http://test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "submit" }),
    }),
    { params: Promise.resolve({ id: "e1" }) },
  );
  return { status: res.status, body: await res.json() };
};

const journey = {
  paymentType: "MILEAGE",
  receipts: [],
  odometerStart: 100,
  odometerEnd: 118,
  journeyStops: ["LTH", "Ikea"],
};

beforeEach(() => {
  h.update.mockReset().mockResolvedValue({ count: 1 });
  h.event.mockReset();
});

describe("POST /api/expenses/[id]/transition: submit", () => {
  it("sends a complete one and gives it its number", async () => {
    expect(await submit()).toMatchObject({
      status: 200,
      body: { reference: "DEK26-0042", status: "PENDING_APPROVAL" },
    });
  });

  it("sends a journey without a receipt, a return, and a late one with a dispens", async () => {
    expect((await submit(journey)).status).toBe(200);
    const back = { ...complete().allocations[0], amount: -45000 };
    expect((await submit({ grossAmount: -45000, allocations: [back] })).status).toBe(200);
    expect((await submit({ purchaseDate: day(-90), deadlineWaivedAt: new Date() })).status).toBe(
      200,
    );
  });

  const card = { paymentType: "CARD", matchedTransactionId: "t1" };
  it.each([
    ["no name", { title: " " }, "expense.incomplete"],
    ["no date", { purchaseDate: null }, "expense.incomplete"],
    ["no amount", { grossAmount: null }, "expense.incomplete"],
    ["a date ahead of today", { purchaseDate: day(2) }, "expense.futureDate"],
    ["a purchase too long ago", { purchaseDate: day(-90) }, "expense.reimbursementTooLate"],
    ["no receipt", { receipts: [] }, "expense.receiptRequired"],
    ["a card purchase with no match", { paymentType: "CARD" }, "expense.matchRequired"],
    [
      "a match of another amount",
      { ...card, matchedTransaction: { amount: -100 } },
      "expense.matchStale",
    ],
    [
      "nowhere to pay",
      { submitter: { ...complete().submitter, bankClearingNumber: null } },
      "expense.payoutRequired",
    ],
    ["no cost centre", { allocations: [] }, "expense.costCenterRequired"],
    [
      "rows that do not add up",
      { allocations: [{ ...complete().allocations[0], amount: 100 }] },
      "expense.allocationsUnbalanced",
    ],
    ["a journey with one stop", { ...journey, journeyStops: ["LTH"] }, "mileage.noRoute"],
    ["a journey with no readings", { ...journey, odometerEnd: null }, "mileage.noReadings"],
  ])("refuses %s", async (_, change, code) => {
    expect(await submit(change)).toMatchObject({ status: 422, body: { error: code } });
    expect(h.update).not.toHaveBeenCalled();
  });
});
