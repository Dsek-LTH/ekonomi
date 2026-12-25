import { beforeEach, expect, it, vi } from "vitest";

// The login is opened as a page, so whatever stops it has to end on one, never on an answer in JSON.
const h = vi.hoisted(() => ({ capabilities: [] as string[], configured: true }));

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "u1",
  loadUser: async () => ({ name: "Test", roles: [], capabilities: h.capabilities }),
}));
vi.mock("@/lib/fortnox", () => ({
  authorizeUrl: (nonce: string) => `https://fortnox.test/login?state=${nonce}`,
  fortnoxConfigured: () => h.configured,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {} }) }));

const { GET } = await import("./route");

const open = async (query: string) => {
  const res = await GET(new Request(`http://localhost/api/fortnox/connect?${query}`));
  return { status: res.status, to: res.headers.get("location") };
};

beforeEach(() => {
  h.capabilities = ["SETTINGS"];
  h.configured = true;
});

it("sends somebody who may to Fortnox", async () => {
  const { to } = await open("mode=service&returnTo=/admin/fortnox");
  expect(to).toMatch(/^https:\/\/fortnox\.test\/login/);
});

it("sends somebody who may not back where they came from, with the reason", async () => {
  h.capabilities = [];
  expect(await open("mode=service&returnTo=/admin/fortnox")).toEqual({
    status: 307,
    to: "/admin/fortnox?fortnox=error&reason=forbidden",
  });
});

it("says so when the server has no Fortnox set up", async () => {
  h.configured = false;
  expect((await open("returnTo=/admin/fortnox")).to).toBe(
    "/admin/fortnox?fortnox=error&reason=unconfigured",
  );
});

it("never sends anybody to another site", async () => {
  h.capabilities = [];
  for (const elsewhere of ["//evil.test", "https://evil.test"])
    expect((await open(`returnTo=${encodeURIComponent(elsewhere)}`)).to).toBe(
      "/expenses?scope=all&fortnox=error&reason=forbidden",
    );
});
