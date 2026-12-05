import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, zipStream, type ZipEntry } from "./zip";

const bytesOf = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(stream).arrayBuffer());

const from = (entries: ZipEntry[]) => {
  const queue = [...entries];
  return async () => queue.shift() ?? null;
};

describe("crc32", () => {
  it("agrees with the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});

/** Whether a command is on this machine. The round trip below needs unzip and python3, which a bare CI image may lack. */
const has = (cmd: string): boolean => {
  try {
    execFileSync("which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

describe("zipStream", () => {
  it.skipIf(!has("unzip") || !has("python3"))(
    "writes an archive unzip reads back, names with å ä ö included",
    async () => {
      const entries = [
        { name: "U-1/1 kvitto.jpg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]) },
        {
          name: "U-2/1 Systembolaget räksmörgås.pdf",
          bytes: new TextEncoder().encode("%PDF-1.4 hej"),
        },
      ];
      const zip = await bytesOf(zipStream(from(entries)));

      const dir = mkdtempSync(join(tmpdir(), "zip-test-"));
      const file = join(dir, "out.zip");
      writeFileSync(file, zip);
      // `unzip -t` checks every entry's CRC against its bytes.
      expect(execFileSync("unzip", ["-t", file]).toString()).toContain("No errors detected");
      // Names and contents through Python's zipfile, which honours the UTF-8 flag. macOS's own unzip does not, and
      // mangles å ä ö where Finder, Windows and every library read them right.
      const read = execFileSync("python3", [
        "-c",
        "import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n: z.read(n).decode('latin-1') for n in z.namelist()}))",
        file,
      ]).toString();
      expect(JSON.parse(read)).toEqual({
        "U-1/1 kvitto.jpg": "\u00ff\u00d8\u00ff\u0001\u0002\u0003",
        "U-2/1 Systembolaget räksmörgås.pdf": "%PDF-1.4 hej",
      });
    },
  );

  it("writes an empty archive when there is nothing to put in it", async () => {
    const zip = await bytesOf(zipStream(from([])));
    expect(zip.length).toBe(22);
  });
});
