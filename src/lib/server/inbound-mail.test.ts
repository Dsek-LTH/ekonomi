import { beforeEach, describe, expect, it, vi } from "vitest";

// What one forwarded mail becomes and how the sync moves through the mailbox. Gmail, storage and the database
// are mocked; the rules in lib/domain/inbound-mail.ts are real.

const PDF = Buffer.from("%PDF-1.4\n%fake\n");
const GIF = Buffer.from("GIF89a....");

const h = vi.hoisted(() => ({
  message: {} as Record<string, unknown>,
  attachments: {} as Record<string, Buffer>,
  history: { ids: [] as string[], historyId: "200" } as
    { ids: string[]; historyId: string } | "gone",
  recent: [] as string[],
  existing: new Set<string>(),
  claimFails: false,
  assignedCreate: vi.fn(),
  assign: vi.fn(),
  docCreate: vi.fn(),
  mailCreate: vi.fn(),
  syncUpdate: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  notify: vi.fn(),
  getMessage: vi.fn(),
  sender: { id: "klara", name: "Klara Ström", roles: ["RESULTATANSVARIG"] } as object | null,
  owned: ["Sexmästeriet"] as string[],
  refreshToken: "enc:refresh" as string | null,
  revoked: false,
}));

vi.mock("./gmail", () => {
  class GmailError extends Error {
    constructor(
      message: string,
      readonly status?: number,
      readonly revoked = false,
    ) {
      super(message);
    }
  }
  const authed = async <T>(value: T) => {
    if (h.revoked)
      throw new GmailError(
        "Google token exchange failed: Token has been expired or revoked.",
        400,
        true,
      );
    return value;
  };
  return {
    GmailError,
    gmailConfig: () => ({ allowedDomain: "dsek.se", mailbox: "fakturor@dsek.se" }),
    getMessage: h.getMessage,
    getAttachment: async (_c: unknown, _m: string, id: string) => h.attachments[id],
    messagesAddedSince: async () => {
      if (h.history === "gone") throw new GmailError("too old", 404);
      return authed(h.history);
    },
    recentMessages: async () => h.recent,
    profile: async () => ({ emailAddress: "fakturor@dsek.se", historyId: "999" }),
    watch: async () => authed({ historyId: "1", expiration: new Date() }),
    stopWatch: async () => {},
    revoke: async () => {},
  };
});

const createMail = async (args: unknown) => {
  h.mailCreate(args);
  if (h.claimFails) throw Object.assign(new Error("unique"), { code: "P2002" });
  return { id: "mail1" };
};

vi.mock("@/lib/server/db", () => ({
  prisma: {
    inboundMail: {
      findUnique: async ({ where }: { where: { gmailId: string } }) =>
        h.existing.has(where.gmailId) ? { id: "seen" } : null,
      create: createMail,
    },
    user: {
      findFirst: async () => h.sender,
      findMany: async () => [{ id: "chief" }],
    },
    resultUnit: {
      findMany: async () => [
        { id: "sex", name: "Sexmästeriet" },
        { id: "cafe", name: "Caféutskottet" },
      ],
    },
    costCenter: { findMany: async () => [{ code: "SEX01" }, { code: "CAFE01" }] },
    gmailSync: {
      upsert: async () => ({ historyId: "100" }),
      findUnique: async () => ({ refreshToken: h.refreshToken }),
      update: h.syncUpdate,
    },
    supplier: { findMany: async () => [] },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        inboundMail: { create: createMail },
        supplierInvoiceDocument: { create: h.assignedCreate, createMany: h.docCreate },
      }),
  },
}));

vi.mock("@/lib/server/storage", () => ({
  putObject: h.put,
  deleteObjectBestEffort: h.del,
  supplierInvoiceInboxKey: (d: string, f: string) => `supplier-invoices/inbox/${d}-${f}`,
}));

vi.mock("@/lib/server/result-units", () => ({
  getPrefixes: async () => [
    { value: "SEX", resultUnitId: "sex", resultUnitName: "Sexmästeriet" },
    { value: "CAFE", resultUnitId: "cafe", resultUnitName: "Caféutskottet" },
  ],
  resultUnitForCode: (code: string) =>
    code.startsWith("SEX")
      ? { resultUnitId: "sex", resultUnitName: "Sexmästeriet" }
      : code.startsWith("CAFE")
        ? { resultUnitId: "cafe", resultUnitName: "Caféutskottet" }
        : null,
  ownedResultUnits: async () => ({ names: h.owned, prefixes: [] }),
}));

vi.mock("@/lib/server/secrets", () => ({
  decryptSecret: (s: string) => s.replace(/^enc:/, ""),
  encryptSecret: (s: string) => `enc:${s}`,
}));

vi.mock("@/lib/server/notify", () => ({ notify: h.notify, deliverSoon: () => {} }));
vi.mock("@/lib/server/invoice-assign", () => ({ assignDocument: h.assign }));

const { connectMailbox, renewWatch, syncInbox } = await import("./inbound-mail");

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const PASS = "mx.google.com; dkim=pass header.i=@dsek.se; dmarc=pass header.from=dsek.se";

function mail(opts: {
  from?: string;
  auth?: string;
  text?: string;
  attachments?: { name: string; id: string; bytes: Buffer; type?: string }[];
}) {
  for (const a of opts.attachments ?? []) h.attachments[a.id] = a.bytes;
  return {
    id: "g1",
    internalDate: "1793000000000",
    payload: {
      mimeType: "multipart/mixed",
      headers: [
        { name: "From", value: opts.from ?? "Klara Ström <klara@dsek.se>" },
        { name: "Subject", value: "Fwd: Faktura 20417" },
        { name: "Authentication-Results", value: opts.auth ?? PASS },
        { name: "Message-ID", value: "<abc@mail.gmail.com>" },
      ],
      parts: [
        { mimeType: "text/plain", body: { data: b64(opts.text ?? "") } },
        ...(opts.attachments ?? []).map((a) => ({
          mimeType: a.type ?? "application/pdf",
          filename: a.name,
          body: { attachmentId: a.id, size: a.bytes.length },
        })),
      ],
    },
  };
}

beforeEach(() => {
  h.history = { ids: ["g1"], historyId: "200" };
  h.recent = [];
  h.existing = new Set();
  h.claimFails = false;
  h.sender = { id: "klara", name: "Klara Ström", roles: ["RESULTATANSVARIG"] };
  h.owned = ["Sexmästeriet"];
  h.refreshToken = "enc:refresh";
  h.revoked = false;
  for (const fn of [
    h.assignedCreate,
    h.assign,
    h.docCreate,
    h.mailCreate,
    h.syncUpdate,
    h.put,
    h.del,
    h.notify,
    h.getMessage,
  ]) {
    fn.mockReset();
  }
  h.assignedCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => data);
  h.getMessage.mockImplementation(async () =>
    mail({ attachments: [{ name: "faktura.pdf", id: "a1", bytes: PDF }] }),
  );
});

/** The one document that was given to a unit as it arrived, which makes its invoice, if any. */
const assigned = () => h.assignedCreate.mock.calls[0]?.[0].data;
const assignment = () => h.assign.mock.calls[0]?.[1];

describe("one mail", () => {
  it("refuses mail from outside dsek.se and keeps no document", async () => {
    h.getMessage.mockResolvedValue(
      mail({
        from: "faktura@lundsslap.se",
        attachments: [{ name: "f.pdf", id: "a1", bytes: PDF }],
      }),
    );
    expect(await syncInbox()).toEqual({ accepted: 0, rejected: 1, skipped: 0 });
    expect(h.mailCreate.mock.calls[0][0].data).toMatchObject({
      status: "REJECTED",
      rejectReason: "foreignDomain",
      // Not a member's: nothing of it is kept to read.
      body: null,
    });
    expect(h.assignedCreate).not.toHaveBeenCalled();
    expect(h.put).not.toHaveBeenCalled();
  });

  it("refuses a dsek.se From that did not authenticate", async () => {
    h.getMessage.mockResolvedValue(
      mail({ auth: "mx.google.com; dkim=fail; dmarc=fail header.from=dsek.se" }),
    );
    await syncInbox();
    expect(h.mailCreate.mock.calls[0][0].data.rejectReason).toBe("notAuthenticated");
    expect(h.assignedCreate).not.toHaveBeenCalled();
  });

  it("puts several PDFs in the Inkorg, and leaves out what only claims to be one", async () => {
    h.getMessage.mockResolvedValue(
      mail({
        attachments: [
          { name: "faktura.pdf", id: "a1", bytes: PDF },
          { name: "specifikation.pdf", id: "a2", bytes: PDF },
          { name: "logo.pdf", id: "a3", bytes: GIF },
          { name: "bild.png", id: "a4", bytes: GIF, type: "image/png" },
        ],
      }),
    );
    expect(await syncInbox()).toEqual({ accepted: 1, rejected: 0, skipped: 0 });
    expect(h.put).toHaveBeenCalledTimes(2);
    // Several PDFs may be one invoice and its specification: no invoice is guessed.
    expect(h.assignedCreate).not.toHaveBeenCalled();
    const rows = h.docCreate.mock.calls[0][0].data;
    expect(rows.map((r: { filename: string }) => r.filename)).toEqual([
      "faktura.pdf",
      "specifikation.pdf",
    ]);
    expect(rows[0]).toMatchObject({ inboundMailId: "mail1", uploadedById: "klara" });
    expect(rows[0].invoiceId).toBeUndefined();
  });

  it("puts a single PDF in the Inkorg when nothing says whose it is", async () => {
    h.owned = [];
    await syncInbox();
    expect(h.assignedCreate).not.toHaveBeenCalled();
    expect(h.docCreate.mock.calls[0][0].data).toHaveLength(1);
  });

  it("refuses a mail without a PDF, saying so", async () => {
    h.getMessage.mockResolvedValue(mail({ text: "Länk till fakturan: https://..." }));
    expect(await syncInbox()).toEqual({ accepted: 0, rejected: 1, skipped: 0 });
    expect(h.mailCreate.mock.calls[0][0].data).toMatchObject({
      status: "REJECTED",
      rejectReason: "noPdf",
    });
    expect(h.assignedCreate).not.toHaveBeenCalled();
    expect(h.docCreate).not.toHaveBeenCalled();
  });

  it("gives it to the unit a cost centre code in the note belongs to, and says why", async () => {
    h.owned = ["Sexmästeriet", "Caféutskottet"];
    h.getMessage.mockResolvedValue(
      mail({
        text: "Till CAFE01 tack\n\n---------- Forwarded message ---------\nFrom: Grossisten <order@grossisten.se>\n",
        attachments: [{ name: "f.pdf", id: "a1", bytes: PDF }],
      }),
    );
    await syncInbox();
    expect(h.mailCreate.mock.calls[0][0].data).toMatchObject({
      note: "Till CAFE01 tack",
      originalFrom: "order@grossisten.se",
      // The whole of it, forwarded part too, to read in the Inkorg.
      body: "Till CAFE01 tack\n\n---------- Forwarded message ---------\nFrom: Grossisten <order@grossisten.se>",
    });
    expect(assigned()).toMatchObject({ filename: "f.pdf", inboundMailId: "mail1" });
    expect(assignment()).toMatchObject({
      doc: { id: assigned().id, inboundMail: { id: "mail1", senderId: "klara" } },
      unit: { id: "cafe", name: "Caféutskottet" },
      actor: { id: null, name: "Klara Ström" },
      note: { author: "Klara Ström", text: "Till CAFE01 tack" },
      forwarderId: "klara",
    });
    expect(h.docCreate).not.toHaveBeenCalled();
  });

  it("falls back to the forwarder's one unit", async () => {
    await syncInbox();
    expect(assignment()).toMatchObject({ unit: { id: "sex" } });
  });

  it("skips a mail it has already read without asking Gmail for it", async () => {
    h.existing.add("g1");
    expect(await syncInbox()).toEqual({ accepted: 0, rejected: 0, skipped: 1 });
    expect(h.getMessage).not.toHaveBeenCalled();
  });

  it("leaves a mail to whoever wrote it first, and clears its own copy of the file", async () => {
    h.claimFails = true;
    expect(await syncInbox()).toEqual({ accepted: 0, rejected: 0, skipped: 1 });
    expect(h.docCreate).not.toHaveBeenCalled();
    expect(h.assignedCreate).not.toHaveBeenCalled();
    expect(h.del).toHaveBeenCalledTimes(1);
  });

  it("writes no row for the mail before its files are stored, so one cut short is read again", async () => {
    h.put.mockRejectedValue(new Error("storage down"));
    await expect(syncInbox()).rejects.toThrow("storage down");
    expect(h.mailCreate).not.toHaveBeenCalled();
  });

  it("clears the stored files when the documents cannot be written", async () => {
    h.assignedCreate.mockRejectedValue(new Error("db down"));
    await expect(syncInbox()).rejects.toThrow("db down");
    expect(h.del).toHaveBeenCalledTimes(1);
  });
});

describe("the sync", () => {
  it("moves the history id on once everything is read", async () => {
    await syncInbox();
    expect(h.syncUpdate).toHaveBeenLastCalledWith({
      where: { id: "singleton" },
      data: expect.objectContaining({ historyId: "200", lastError: null }),
    });
  });

  it("does not move it past a mail that failed, and records why", async () => {
    h.getMessage.mockRejectedValue(new Error("Gmail is down"));
    await expect(syncInbox()).rejects.toThrow();
    expect(h.syncUpdate).toHaveBeenCalledTimes(1);
    expect(h.syncUpdate.mock.calls[0][0].data).toEqual({ lastError: "Gmail is down" });
  });

  it("lists the last week instead when Gmail's history has run out", async () => {
    h.history = "gone";
    h.recent = ["g1"];
    expect(await syncInbox()).toMatchObject({ accepted: 1 });
    expect(h.syncUpdate.mock.calls.at(-1)![0].data.historyId).toBe("999");
  });

  it("does nothing while the mailbox is not connected", async () => {
    h.refreshToken = null;
    expect(await syncInbox()).toBeNull();
    expect(await renewWatch()).toBeNull();
    expect(h.getMessage).not.toHaveBeenCalled();
    expect(h.syncUpdate).not.toHaveBeenCalled();
  });

  it("forgets the login when Google no longer accepts it", async () => {
    h.revoked = true;
    await expect(syncInbox()).rejects.toThrow();
    expect(h.syncUpdate.mock.calls[0][0].data).toMatchObject({
      refreshToken: null,
      watchExpiresAt: null,
    });
  });
});

describe("connecting the mailbox", () => {
  it("stores the login encrypted, says who connected it, and starts the watch", async () => {
    await connectMailbox("fresh", "ludwig");
    expect(h.syncUpdate.mock.calls[0][0].data).toMatchObject({
      refreshToken: "enc:fresh",
      connectedAddress: "fakturor@dsek.se",
      connectedById: "ludwig",
      watchExpiresAt: null,
      lastError: null,
    });
    expect(h.syncUpdate.mock.calls[1][0].data).toHaveProperty("watchExpiresAt");
  });
});
