import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./stock-state", () => ({
  heldOnHandMany: async (_: unknown, products: { id: string }[]) =>
    new Map(products.map((p) => [p.id, { units: 10 }])),
}));
vi.mock("./stock-replay", () => ({ replayProduct: async () => {} }));

const { issueBatch } = await import("./stock-issue");

const DAY = new Date("2026-11-07");
const written = [
  { id: "e1", productId: "p1", units: -2, occurredAt: DAY },
  { id: "e2", productId: "p2", units: -1, occurredAt: DAY },
];
const create = vi.fn();
let already: typeof written = [];

const issue = (lines: { productId: string; units: number }[], occurredAt = DAY) =>
  issueBatch(
    {
      stockEntry: { findMany: async () => already, create },
      stockProduct: {
        findMany: async () =>
          [...new Set(lines.map((l) => l.productId))].map((id) => ({ id, name: id })),
      },
      stockChange: { create: async () => {} },
    } as never,
    { stock: "cafe", batchId: "b1", occurredAt, lines, actorId: "u1" },
  );

beforeEach(() => {
  already = [];
  create.mockReset().mockResolvedValue({ id: "new" });
});

describe("issueBatch", () => {
  it("answers a retry with what was written the first time", async () => {
    already = written;
    const again = await issue([
      { productId: "p2", units: 1 },
      { productId: "p1", units: 1 },
      { productId: "p1", units: 1 },
    ]);
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a changed figure",
      [
        { productId: "p1", units: 3 },
        { productId: "p2", units: 1 },
      ],
      DAY,
    ],
    ["a product fewer", [{ productId: "p1", units: 2 }], DAY],
    [
      "another day",
      [
        { productId: "p1", units: 2 },
        { productId: "p2", units: 1 },
      ],
      new Date("2026-11-06"),
    ],
  ])("refuses a retry with %s, which would look saved", async (_, lines, day) => {
    already = written;
    expect(await issue(lines, day)).toEqual({ ok: false, error: "stock.batchChanged" });
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses what storage does not hold, naming the product", async () => {
    expect(await issue([{ productId: "p1", units: 11 }])).toEqual({
      ok: false,
      error: "stock.notEnoughOnShelf",
      values: { name: "p1", have: 10, want: 11 },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("writes a new batch", async () => {
    expect(await issue([{ productId: "p1", units: 2 }])).toMatchObject({
      ok: true,
      duplicate: false,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });
});
