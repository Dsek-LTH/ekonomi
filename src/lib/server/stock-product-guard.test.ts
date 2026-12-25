import { beforeEach, describe, expect, it, vi } from "vitest";

// Where the drink type is filed, it alone decides a product's group: the one linked to it, made on first use.

const h = vi.hoisted(() => ({
  linked: null as { id: string } | null,
  named: null as { id: string } | null,
  codes: [] as string[],
  owner: null as { id: string; name: string } | null,
  update: vi.fn(),
  create: vi.fn(async () => ({ id: "made" })),
}));

vi.mock("./db", () => ({
  prisma: {
    stockProduct: {
      findMany: async () => h.codes.map((ean) => ({ ean })),
      findUnique: async () => h.owner,
    },
    stockGroup: {
      findUnique: async () => h.linked,
      findFirst: async () => h.named,
      update: h.update,
      create: h.create,
    },
  },
}));

vi.mock("@/lib/api/guard", () => ({ fail: (_: number, code: string) => ({ code }) }));

const { categoryGroup, withBarcode } = await import("./stock-product-guard");

beforeEach(() => {
  h.linked = null;
  h.named = null;
  h.update.mockClear();
  h.create.mockClear();
});

describe("categoryGroup", () => {
  it("is the group already linked to the drink type", async () => {
    h.linked = { id: "wine" };
    expect(await categoryGroup("alcohol", "VIN")).toBe("wine");
    expect(h.create).not.toHaveBeenCalled();
  });

  it("links a group of the drink type's name that is not linked yet", async () => {
    h.named = { id: "beer" };
    expect(await categoryGroup("alcohol", "OL")).toBe("beer");
    expect(h.update).toHaveBeenCalledWith({ where: { id: "beer" }, data: { category: "OL" } });
    expect(h.create).not.toHaveBeenCalled();
  });

  it("makes one, named and ordered as Folkhälsomyndigheten lists it", async () => {
    expect(await categoryGroup("alcohol", "SPRITDRYCK")).toBe("made");
    expect(h.create).toHaveBeenCalledWith({
      data: { stockId: "alcohol", name: "Spritdryck", category: "SPRITDRYCK", sortOrder: 3 },
      select: { id: true },
    });
  });
});

describe("withBarcode", () => {
  const taken = () => Object.assign(new Error("unique"), { code: "P2002" });
  beforeEach(() => {
    h.codes = [];
    h.owner = null;
  });

  it("hands out the next of the section's codes when somebody got the first", async () => {
    const tried: string[] = [];
    const saved = await withBarcode(null, async (ean) => {
      tried.push(ean);
      if (tried.length === 1) {
        h.codes = [ean];
        throw taken();
      }
      return ean;
    });
    expect(tried).toHaveLength(2);
    expect(tried[0]).not.toBe(tried[1]);
    expect(saved).toBe(tried[1]);
  });

  it("names the owner of a typed barcode taken in the meantime", async () => {
    h.owner = { id: "p2", name: "Norrlands Guld" };
    const save = vi.fn(async () => {
      throw taken();
    });
    expect(await withBarcode("7310070120", save)).toEqual({ code: "stock.eanTaken" });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("passes any other failure on", async () => {
    await expect(
      withBarcode(null, async () => {
        throw new Error("database down");
      }),
    ).rejects.toThrow("database down");
  });
});
