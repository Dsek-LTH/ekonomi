import { beforeEach, describe, expect, it, vi } from "vitest";

// Deleting an utlägg takes its receipt files with it, and never under an export.

const base = {
  id: "e1",
  reference: "DEK26-0042",
  submitterId: "u1",
  status: "DRAFT",
  receipts: [{ objectKey: "a" }, { objectKey: "b" }],
  exportClaimState: null as string | null,
  exportClaimedAt: null as Date | null,
  exportClaimedBy: null as { name: string } | null,
};

const h = vi.hoisted(() => ({
  expense: null as unknown,
  capabilities: [] as string[],
  deleteObject: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u1",
  loadUser: async () => ({
    name: "Ludde",
    email: "l@dsek.se",
    studentId: "lu1234ab-s",
    roles: ["ORDINARIE"],
    capabilities: h.capabilities,
  }),
}));
vi.mock("@/lib/server/storage", () => ({ deleteObject: h.deleteObject }));
vi.mock("@/lib/server/notify", () => ({ notify: async () => {}, deliverSoon: () => {} }));
vi.mock("@/lib/server/db", () => ({
  prisma: { expense: { findUnique: async () => h.expense, deleteMany: h.deleteMany } },
}));

const { DELETE } = await import("./route");

const remove = async (change: Partial<typeof base> = {}) => {
  h.expense = { ...base, ...change };
  const res = await DELETE(new Request("http://test"), { params: Promise.resolve({ id: "e1" }) });
  return { status: res.status, error: res.status === 204 ? null : (await res.json()).error };
};

beforeEach(() => {
  h.capabilities = [];
  h.deleteObject.mockReset().mockResolvedValue(undefined);
  h.deleteMany.mockReset().mockResolvedValue({ count: 1 });
});

describe("DELETE /api/expenses/[id]", () => {
  it("removes the files, then the utlägg", async () => {
    expect((await remove()).status).toBe(204);
    expect(h.deleteObject.mock.calls).toEqual([["a"], ["b"]]);
    expect(h.deleteMany).toHaveBeenCalledOnce();
  });

  it("keeps the utlägg when a file would not go, having tried them all", async () => {
    h.deleteObject.mockRejectedValueOnce(new Error("down"));
    expect(await remove()).toEqual({ status: 503, error: "expense.receiptDeleteFailed" });
    expect(h.deleteObject).toHaveBeenCalledTimes(2);
    expect(h.deleteMany).not.toHaveBeenCalled();
  });

  it("is refused to a member once signed, but not to an admin", async () => {
    expect(await remove({ status: "APPROVED" })).toEqual({
      status: 403,
      error: "expense.deleteSignedAdminOnly",
    });
    h.capabilities = ["ADMIN"];
    expect((await remove({ status: "APPROVED" })).status).toBe(204);
  });

  it("is refused while an export holds it, before any file goes", async () => {
    h.capabilities = ["ADMIN"];
    const held = { status: "BOOKED", exportClaimState: "CLAIMED", exportClaimedAt: new Date() };
    expect(await remove(held)).toEqual({ status: 409, error: "expense.exportInProgress" });
    expect(h.deleteObject).not.toHaveBeenCalled();
  });

  it("is refused when an export took the lock while the files were going", async () => {
    h.deleteMany.mockResolvedValue({ count: 0 });
    expect(await remove()).toEqual({ status: 409, error: "expense.changedMeanwhile" });
  });
});
