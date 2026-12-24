import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  capabilities: ["BOOKKEEPING"] as string[],
  task: null as { id: string; financialYear: number; area: string | null } | null,
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u4",
  loadUser: async () => ({
    name: "Maja Holm",
    email: "m@dsek.se",
    studentId: "ma3456ho-s",
    roles: ["SKATTMASTARE"],
    capabilities: h.capabilities,
  }),
}));

vi.mock("@/lib/server/db", () => ({
  prisma: { closingTask: { findUnique: async () => h.task, update: h.update, delete: h.remove } },
}));

const { PATCH, DELETE } = await import("./route");

const ctx = (year = "1") => ({ params: Promise.resolve({ year, task: "t1" }) });
const URL = "http://test/api/closing/1/tasks/t1";
const patch = (body: unknown, year?: string) =>
  PATCH(new Request(URL, { method: "PATCH", body: JSON.stringify(body) }), ctx(year));
const remove = () => DELETE(new Request(URL, { method: "DELETE" }), ctx());

const todo = { id: "t1", financialYear: 1, area: null };
const area = { id: "t1", financialYear: 1, area: "EXPENSES" };

beforeEach(() => {
  vi.clearAllMocks();
  h.capabilities = ["BOOKKEEPING"];
  h.task = todo;
});

describe("PATCH /api/closing/[year]/tasks/[task]", () => {
  it("sets the stage by hand on a todo and on an area alike", async () => {
    for (const task of [todo, area]) {
      h.task = task;
      expect((await patch({ stage: "DONE" })).status).toBe(204);
      expect(h.update).toHaveBeenLastCalledWith({ where: { id: "t1" }, data: { stage: "DONE" } });
    }
  });

  it("writes only what it was sent", async () => {
    await patch({ guide: "  Börja med hyran.  " });
    expect(h.update).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { guide: "Börja med hyran." },
    });
  });

  it("renames a todo, but not to nothing, and never an area", async () => {
    expect((await patch({ title: "Hyran" })).status).toBe(204);
    expect((await patch({ title: " " })).status).toBeGreaterThanOrEqual(400);
    h.task = area;
    expect((await patch({ title: "Hyran" })).status).toBe(422);
    expect(h.update).toHaveBeenCalledTimes(1);
  });

  it("is a 404 for a task of another year", async () => {
    expect((await patch({ stage: "DONE" }, "2")).status).toBe(404);
  });

  it("refuses a revisor, who only reads the list", async () => {
    h.capabilities = ["BOOKKEEPING_VIEW", "AUDIT_REVIEW"];
    expect((await patch({ stage: "DONE" })).status).toBe(403);
    expect((await remove()).status).toBe(403);
    expect(h.update).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/closing/[year]/tasks/[task]", () => {
  it("removes a todo and keeps an area", async () => {
    expect((await remove()).status).toBe(204);
    h.task = area;
    expect((await remove()).status).toBe(422);
    expect(h.remove).toHaveBeenCalledTimes(1);
  });
});
