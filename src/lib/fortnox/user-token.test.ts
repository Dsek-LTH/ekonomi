import { beforeEach, describe, expect, it, vi } from "vitest";

// getUserToken: only a refusal ends a bookkeeper's Fortnox login, and two refreshes at once make one.

const h = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  queue: Promise.resolve() as Promise<unknown>,
}));

vi.mock("@/lib/server/secrets", () => ({
  encryptSecret: (s: string) => s,
  decryptSecret: (s: string) => s,
}));

vi.mock("@/lib/server/db", () => {
  const fortnoxUserSession = {
    findUnique: async () => (h.session ? { ...h.session } : null),
    update: async ({ data }: { data: Record<string, unknown> }) => {
      h.session = { ...h.session, ...data };
    },
    deleteMany: async () => {
      h.session = null;
      return { count: 1 };
    },
  };
  return {
    prisma: {
      fortnoxUserSession,
      // One at a time, as the advisory lock makes them.
      $transaction: (fn: (tx: unknown) => Promise<unknown>) => {
        const run = h.queue.then(() => fn({ $executeRaw: async () => 1, fortnoxUserSession }));
        h.queue = run.catch(() => {});
        return run;
      },
    },
  };
});

process.env.FORTNOX_CLIENT_ID = "client";
process.env.FORTNOX_CLIENT_SECRET = "secret";
process.env.FORTNOX_REDIRECT_URI = "http://localhost/api/fortnox/callback";

const { getUserToken, FortnoxAuthRequiredError } = await import("./index");

const answer = (status: number, body: object) => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const renewed = {
  access_token: "new-access",
  refresh_token: "new-refresh",
  expires_in: 3600,
  scope: "",
};

beforeEach(() => {
  h.session = {
    userId: "u1",
    accessToken: "old-access",
    refreshToken: "old-refresh",
    tokenExpiresAt: new Date(Date.now() - 60_000),
    sessionExpiresAt: new Date(Date.now() + 60 * 60_000),
    scopes: "bookkeeping",
  };
});

describe("getUserToken", () => {
  it("keeps the login when Fortnox is merely down", async () => {
    answer(503, {});
    const err = await getUserToken("u1").catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(FortnoxAuthRequiredError);
    expect(h.session).not.toBeNull();
  });

  it("ends the login when Fortnox refuses the refresh", async () => {
    answer(400, { error: "invalid_grant" });
    await expect(getUserToken("u1")).rejects.toBeInstanceOf(FortnoxAuthRequiredError);
    expect(h.session).toBeNull();
  });

  it("refreshes once for two requests at the same moment", async () => {
    const fetch = answer(200, renewed);
    expect(await Promise.all([getUserToken("u1"), getUserToken("u1")])).toEqual([
      "new-access",
      "new-access",
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(h.session?.refreshToken).toBe("new-refresh");
  });
});
