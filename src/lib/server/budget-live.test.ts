import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  clients: [] as unknown[],
  /** The first connection is lost while LISTEN is on its way. */
  thrown: null as unknown,
}));

vi.mock("pg", () => ({
  Client: class extends EventEmitter {
    first = h.clients.push(this) === 1;
    connect = async () => {};
    end = async () => {};
    query = async () => {
      if (!this.first) return;
      const lost = new Error("Connection terminated unexpectedly");
      // pg tells the client's listeners and refuses the query. With no listener, emit throws, which in
      // the socket's own callback is an uncaught exception.
      try {
        this.emit("error", lost);
      } catch (e) {
        h.thrown = e;
      }
      throw lost;
    };
  },
}));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("./db", () => ({ prisma: {} }));
vi.mock("./env", () => ({ serverEnv: () => "postgres://test" }));

const { subscribeBudget } = await import("./budget-live");

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("survives losing the database between connecting and LISTEN, and tries again", async () => {
  const unsubscribe = subscribeBudget("b1", () => {});
  await vi.advanceTimersByTimeAsync(0);
  expect(h.thrown).toBeNull();
  expect(h.clients).toHaveLength(1);

  await vi.advanceTimersByTimeAsync(2_000);
  expect(h.clients).toHaveLength(2);

  // One retry, not one for the event and one for the refused query.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.clients).toHaveLength(2);
  unsubscribe();
});
