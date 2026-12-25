import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  capabilities: ["BOOKKEEPING"] as string[],
  status: "BOOKED" as string,
  documentKey: "doc/1" as string | null,
  incomeVoucherSeries: "A" as string | null,
  /** Whether the report is in the shape booked before the per-day voucher. */
  legacy: false,
  by: {} as { reviewed: string; created: string; manual: string | null },
  /** Vouchers Fortnox already has: date, description, label. */
  existing: [] as { date: string; description: string; label: string }[],
  /** Whether the look in Fortnox could be made. */
  checked: true,
  calls: [] as string[],
  createVoucher: vi.fn(),
  uploadInboxFile: vi.fn(),
  connectFile: vi.fn(),
  verificationUpdate: vi.fn(),
  reportUpdate: vi.fn(),
  claim: { exportClaimState: null, exportClaimedAt: null } as {
    exportClaimState: string | null;
    exportClaimedAt: Date | null;
  },
}));

const READ_AT = new Date("2026-03-02T10:00:00Z");
const CLEARED = { exportClaimedById: null, exportClaimedAt: null, exportClaimState: null };
/** What was written to the day, in order: the lock's steps and the status. */
const written = () =>
  h.reportUpdate.mock.calls.map(([{ data }]) => data.status ?? data.exportClaimState ?? "released");

vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => "bookkeeper",
  loadUser: async () => ({
    name: "Skattmästare",
    email: "s@dsek.se",
    studentId: "sk1234tm-s",
    roles: ["SKATTMASTARE"],
    capabilities: h.capabilities,
  }),
}));

vi.mock("@/lib/server/db", () => ({
  prisma: {
    incomeReport: {
      findUnique: async () => ({
        id: "r1",
        source: "ZETTLE",
        resultUnitId: h.legacy ? "kallaren" : null,
        status: h.status,
        documentKey: h.documentKey,
        updatedAt: READ_AT,
        reviewedById: h.by.reviewed,
        manualVoucherById: h.by.manual,
        ...h.claim,
        exportClaimedBy: h.claim.exportClaimState ? { name: "Bokföraren" } : null,
        documentFilename: "intaktsrakning.pdf",
        verification: {
          id: "v1",
          createdById: h.by.created,
          date: new Date("2026-03-01"),
          description: h.legacy ? "Zettle - Källaren" : "Zettle",
          lines: [
            {
              account: "3001",
              debit: 0,
              credit: 125000,
              description: null,
              costCenter: { code: "KAL01", source: "FORTNOX", active: true },
            },
          ],
        },
      }),
      updateMany: h.reportUpdate,
    },
    bookkeepingSettings: {
      findUnique: async () => ({ incomeVoucherSeries: h.incomeVoucherSeries }),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        verification: { update: h.verificationUpdate },
        incomeReport: { updateMany: h.reportUpdate },
      }),
  },
}));

class FortnoxError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

vi.mock("@/lib/fortnox", () => ({
  getConnection: async () => ({}),
  getUserToken: async () => "tok",
  createVoucher: (...a: unknown[]) => {
    h.calls.push("createVoucher");
    return h.createVoucher(...a);
  },
  uploadInboxFile: (...a: unknown[]) => {
    h.calls.push("uploadInboxFile");
    return h.uploadInboxFile(...a);
  },
  connectFileToVoucher: (...a: unknown[]) => {
    h.calls.push("connectFileToVoucher");
    return h.connectFile(...a);
  },
  FortnoxAuthRequiredError: class extends Error {},
  FortnoxError,
  refusedByFortnox: (e: unknown) =>
    e instanceof FortnoxError && e.status !== undefined && e.status >= 400 && e.status < 500,
}));

vi.mock("@/lib/income/duplicate", async () => {
  const { incomeVoucherCoversDay, incomeVoucherKey } = await import("@/lib/income/voucher");
  return {
    fortnoxIncomeVouchers: async () => {
      h.calls.push("fortnoxIncomeVouchers");
      return {
        checked: h.checked,
        forDay: (date: string, source: "ZETTLE" | "SWISH") =>
          h.existing.find((v) => v.date === date && incomeVoucherCoversDay(source, v.description))
            ?.label ?? null,
        exact: (date: string, description: string) =>
          h.existing.find(
            (v) => incomeVoucherKey(v.date, v.description) === incomeVoucherKey(date, description),
          )?.label ?? null,
      };
    },
  };
});

vi.mock("@/lib/server/storage", () => ({
  getObjectBuffer: async () => ({ bytes: new Uint8Array([1, 2, 3]) }),
}));

const { POST } = await import("./route");

const exportIt = () =>
  POST(new Request("http://test/api/income/reports/r1/export", { method: "POST" }), {
    params: Promise.resolve({ id: "r1" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.calls = [];
  h.capabilities = ["BOOKKEEPING"];
  h.status = "BOOKED";
  h.documentKey = "doc/1";
  h.incomeVoucherSeries = "A";
  h.legacy = false;
  h.by = { reviewed: "u2", created: "u2", manual: null };
  h.existing = [];
  h.checked = true;
  h.uploadInboxFile.mockResolvedValue("file-1");
  h.createVoucher.mockResolvedValue({ series: "B", number: 7, year: 10 });
  h.connectFile.mockResolvedValue(undefined);
  h.verificationUpdate.mockResolvedValue({});
  h.reportUpdate.mockResolvedValue({ count: 1 });
  h.claim = { exportClaimState: null, exportClaimedAt: null };
});

describe("POST /api/income/reports/[id]/export", () => {
  it("refuses anybody who is not a bookkeeper", async () => {
    h.capabilities = [];
    expect((await exportIt()).status).toBe(403);
    expect(h.calls).toEqual([]);
  });

  it("refuses a revisor, who may read the books and not work them", async () => {
    h.capabilities = ["BOOKKEEPING_VIEW", "BUDGET_VIEW", "STOCK_VIEW"];
    expect((await exportIt()).status).toBe(403);
    expect(h.calls).toEqual([]);
  });

  it.each(["reviewed", "created", "manual"] as const)(
    "refuses whoever %s it, unless exempt",
    async (part) => {
      h.by = { ...h.by, [part]: "bookkeeper" };
      const res = await exportIt();
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe("income.ownBooking");
      expect(h.calls).toEqual([]);
      h.capabilities = ["BOOKKEEPING", "REVIEW_OWN_BOOKING"];
      expect((await exportIt()).status).toBe(200);
    },
  );

  it("refuses a report that has not been booked", async () => {
    for (const status of ["DRAFT", "EXPORTED"]) {
      h.status = status;
      const res = await exportIt();
      expect(res.status).toBe(409);
      await expect(res.json()).resolves.toMatchObject({ error: "income.exportOnlyBooked" });
    }
    expect(h.calls).toEqual([]);
  });

  it("files under the takings' own series when one is set", async () => {
    h.incomeVoucherSeries = "B";
    await exportIt();
    expect(h.createVoucher.mock.calls[0][1]).toMatchObject({ series: "B" });
  });

  it("refuses when no series is chosen for takings: there is no shared default", async () => {
    h.incomeVoucherSeries = null;
    const res = await exportIt();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "settings.incomeSeriesUnset" });
    expect(h.createVoucher).not.toHaveBeenCalled();
  });

  it("checks for a duplicate before it uploads anything", async () => {
    await exportIt();
    expect(h.calls[0]).toBe("fortnoxIncomeVouchers");
    expect(h.calls).toEqual([
      "fortnoxIncomeVouchers",
      "uploadInboxFile",
      "createVoucher",
      "connectFileToVoucher",
    ]);
  });

  it("refuses a day Fortnox already has, and writes nothing", async () => {
    h.existing = [{ date: "2026-03-01", description: "Zettle", label: "B-3" }];
    const res = await exportIt();
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: "income.alreadyInFortnox" });
    // Nothing uploaded, nothing created, nothing flipped.
    expect(h.calls).toEqual(["fortnoxIncomeVouchers"]);
    expect(written()).toEqual(["CLAIMED", "released"]);
  });

  it("stops when it could not look for a duplicate", async () => {
    h.checked = false;
    const res = await exportIt();
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error: "income.duplicateCheckFailed" });
    expect(h.calls).toEqual(["fortnoxIncomeVouchers"]);
  });

  it("refuses a whole day when Fortnox has any older voucher for some of it", async () => {
    for (const description of ["Zettle - Källaren", "IR Zettle - Pub", "Zettleavgifter"]) {
      h.existing = [{ date: "2026-03-01", description, label: "B-3" }];
      expect((await exportIt()).status, description).toBe(409);
    }
  });

  it("does not take another method's voucher, or another day's, for this one", async () => {
    h.existing = [
      { date: "2026-03-01", description: "Swish - Källaren", label: "B-1" },
      { date: "2026-03-02", description: "Zettle", label: "B-2" },
    ];
    expect((await exportIt()).status).toBe(200);
  });

  it("matches an old per-verksamhet day on its own text only", async () => {
    h.legacy = true;
    h.existing = [{ date: "2026-03-01", description: "Zettle - Pub", label: "B-4" }];
    expect((await exportIt()).status).toBe(200);
    h.existing = [{ date: "2026-03-01", description: "IR Zettle - Källaren", label: "B-5" }];
    expect((await exportIt()).status).toBe(409);
  });

  it("records the voucher and flips the report", async () => {
    const res = await exportIt();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ label: "B-7" });
    expect(h.verificationUpdate).toHaveBeenCalledWith({
      where: { id: "v1" },
      data: expect.objectContaining({ fortnoxSeries: "B", fortnoxNumber: 7 }),
    });
    expect(written()).toEqual(["CLAIMED", "SENT", "EXPORTED"]);
    const token = h.reportUpdate.mock.calls[0][0].data.exportClaimedAt;
    expect(h.reportUpdate).toHaveBeenLastCalledWith({
      where: { id: "r1", status: "BOOKED", exportClaimedAt: token },
      data: { status: "EXPORTED", ...CLEARED },
    });
  });

  it("sends öre as decimal SEK", async () => {
    await exportIt();
    expect(h.createVoucher.mock.calls[0][1].rows).toEqual([
      { account: 3001, debit: 0, credit: 1250, costCenter: "KAL01", description: undefined },
    ]);
  });

  it("writes nothing locally when Fortnox refuses the voucher", async () => {
    h.createVoucher.mockRejectedValue(new FortnoxError("Serien är låst", 400));
    const res = await exportIt();
    expect(res.status).toBe(400);
    expect(written()).toEqual(["CLAIMED", "SENT", "released"]);
    expect(h.verificationUpdate).not.toHaveBeenCalled();
  });

  it("takes the lock on the day as it was read", async () => {
    await exportIt();
    expect(h.reportUpdate.mock.calls[0][0].where).toEqual({
      id: "r1",
      status: "BOOKED",
      updatedAt: READ_AT,
      exportClaimState: null,
      exportClaimedAt: null,
    });
  });

  it("asks Fortnox nothing when another export got there first", async () => {
    h.reportUpdate.mockResolvedValue({ count: 0 });
    const res = await exportIt();
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: "income.changedMeanwhile" });
    expect(h.calls).toEqual([]);
  });

  it.each([
    ["exportInProgress", "SENT", 0],
    ["exportUncertain", "UNCERTAIN", 0],
    ["exportUncertain", "SENT", 11],
  ])("answers %s for a %s lock %i minutes old", async (error, state, minutes) => {
    h.claim = {
      exportClaimState: state,
      exportClaimedAt: new Date(Date.now() - minutes * 60_000),
    };
    const res = await exportIt();
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: `income.${error}`,
      errorValues: { name: "Bokföraren" },
    });
    expect(h.calls).toEqual([]);
  });

  it("sends nothing once its lock has been taken over", async () => {
    h.reportUpdate.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect((await exportIt()).status).toBe(409);
    expect(h.createVoucher).not.toHaveBeenCalled();
  });

  it("keeps the lock as uncertain when Fortnox gives no clear answer", async () => {
    h.createVoucher.mockRejectedValue(new Error("timeout"));
    const res = await exportIt();
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error: "income.exportUncertain" });
    expect(written()).toEqual(["CLAIMED", "SENT", "UNCERTAIN"]);
  });

  it("names the voucher and stays locked when it was made but not recorded", async () => {
    h.verificationUpdate.mockRejectedValue(new Error("database down"));
    const res = await exportIt();
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: "income.exportUnrecorded",
      errorValues: { label: "B-7" },
    });
    expect(written()).toEqual(["CLAIMED", "SENT", "UNCERTAIN"]);
  });

  it("says so when the document could not be attached, with the day exported all the same", async () => {
    h.connectFile.mockRejectedValue(new Error("no such file"));
    const res = await exportIt();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ attachWarning: "no such file" });
    expect(written().at(-1)).toBe("EXPORTED");
  });
});
