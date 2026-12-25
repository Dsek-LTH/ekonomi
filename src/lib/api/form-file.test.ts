import { describe, expect, it, vi } from "vitest";

// guard.ts reaches the session and the database through this. Only its `fail` is used here.
vi.mock("@/lib/server/current-user", () => ({
  resolveUserId: async () => null,
  loadUser: async () => null,
}));

const { fail } = await import("./guard");
const { readFormFile } = await import("./form-file");

const MB = 1024 * 1024;
const limit = { maxBytes: 10, tooLarge: () => fail(413, "test.tooLarge") };

const upload = (field: string | File, headers?: Record<string, string>) => {
  const form = new FormData();
  form.append("file", field);
  return new Request("http://test/upload", { method: "POST", body: form, headers });
};
const fileOf = (bytes: number) => new File([new Uint8Array(bytes)], "kvitto.pdf");

async function refusal(req: Request, opts: Parameters<typeof readFormFile>[1] = limit) {
  const read = await readFormFile(req, opts);
  if (read.ok) throw new Error("expected a refusal");
  return { status: read.res.status, body: await read.res.json() };
}

describe("readFormFile", () => {
  it("gives the file, up to and including the limit", async () => {
    const read = await readFormFile(upload(fileOf(10)), limit);
    expect(read.ok && [read.file.name, read.file.size]).toEqual(["kvitto.pdf", 10]);
  });

  it("refuses a body declared too large without reading it", async () => {
    const req = upload(fileOf(1), { "content-length": String(10 + MB + 1) });
    expect(await refusal(req)).toEqual({ status: 413, body: { error: "test.tooLarge" } });
    expect(req.bodyUsed).toBe(false);
  });

  it("lets the declared size pass the limit by the envelope only", async () => {
    const atMost = upload(fileOf(1), { "content-length": String(10 + MB) });
    expect((await readFormFile(atMost, limit)).ok).toBe(true);

    const own = { ...limit, envelopeBytes: 100 };
    const over = upload(fileOf(1), { "content-length": "111" });
    expect((await refusal(over, own)).status).toBe(413);
    expect(over.bodyUsed).toBe(false);
  });

  it("refuses a body that is not multipart", async () => {
    const req = new Request("http://test/upload", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json" },
    });
    expect(await refusal(req)).toEqual({
      status: 400,
      body: { error: "request.expectedMultipart" },
    });
  });

  it("refuses a form where the field is not a file", async () => {
    expect(await refusal(upload("text"))).toEqual({
      status: 400,
      body: { error: "request.noFile" },
    });
  });

  it("refuses an empty file", async () => {
    expect(await refusal(upload(fileOf(0)))).toEqual({
      status: 413,
      body: { error: "test.tooLarge" },
    });
  });

  it("refuses a file over the limit, whatever was declared", async () => {
    expect(await refusal(upload(fileOf(11)))).toEqual({
      status: 413,
      body: { error: "test.tooLarge" },
    });
  });
});
