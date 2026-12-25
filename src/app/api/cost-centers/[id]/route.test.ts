import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  count: {} as Record<string, number>,
  active: true,
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u1",
  loadUser: async () => ({
    name: "Admin",
    email: "a@dsek.se",
    studentId: "ad1234ab-s",
    roles: ["ADMIN"],
    capabilities: ["ADMIN", "SETTINGS"],
  }),
}));
vi.mock("@/lib/domain/permissions", async (actual) => ({
  ...(await actual<typeof import("@/lib/domain/permissions")>()),
  canAccessSettings: () => true,
}));
vi.mock("@/lib/server/db", () => ({
  prisma: {
    costCenter: {
      findUnique: async () => ({ id: "c1", code: "CAF01", source: "LOCAL", active: h.active }),
      findUniqueOrThrow: async () => ({ _count: h.count }),
      update: h.update,
      delete: h.remove,
    },
  },
}));

const { DELETE } = await import("./route");
const remove = () => DELETE(new Request("http://test"), { params: Promise.resolve({ id: "c1" }) });

beforeEach(() => {
  h.count = { allocations: 0, stockPlaces: 0, invoiceAllocations: 0 };
  h.active = true;
  h.update.mockReset();
  h.remove.mockReset();
});

it("deletes one nothing refers to", async () => {
  await expect((await remove()).json()).resolves.toEqual({ retired: false });
  expect(h.remove).toHaveBeenCalledWith({ where: { id: "c1" } });
});

it("retires one that only a stock place uses", async () => {
  h.count.stockPlaces = 2;
  await expect((await remove()).json()).resolves.toEqual({ retired: true, used: 2 });
  expect(h.remove).not.toHaveBeenCalled();
  expect(h.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { active: false } });
});

it("refuses one already retired and still in use", async () => {
  h.count.invoiceAllocations = 1;
  h.active = false;
  expect((await remove()).status).toBe(409);
  expect(h.remove).not.toHaveBeenCalled();
});
