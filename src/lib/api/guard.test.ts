import { expect, it, vi } from "vitest";

vi.mock("@/lib/server/current-user", () => ({ resolveUserId: vi.fn(), loadUser: vi.fn() }));

const { fail, orTaken } = await import("./guard");

const taken = () => fail(409, "card.exists");

it("hands back what was written", async () => {
  expect(await orTaken(async () => "row", taken)).toBe("row");
});

it("answers for a value somebody else has, and lets any other failure through", async () => {
  const refused = (code: string) => async () => {
    throw Object.assign(new Error(code), { code });
  };
  const res = await orTaken(refused("P2002"), taken);
  expect((res as Response).status).toBe(409);
  await expect(orTaken(refused("P2025"), taken)).rejects.toThrow("P2025");
});
