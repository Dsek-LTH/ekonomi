// Reading the one file of a multipart upload, with the size limit held before and after the body is read.
import type { NextResponse } from "next/server";
import { fail } from "@/lib/api/guard";

/** The multipart envelope is a little larger than the file. Loose on purpose: `file.size` holds the limit. */
const ENVELOPE_BYTES = 1024 * 1024;

/** The file in the form's "file" field, or the response saying why not. An empty file is refused as `tooLarge` too. */
export async function readFormFile(
  req: Request,
  {
    maxBytes,
    envelopeBytes = ENVELOPE_BYTES,
    tooLarge,
  }: { maxBytes: number; envelopeBytes?: number; tooLarge: () => NextResponse },
): Promise<{ ok: true; file: File } | { ok: false; res: NextResponse }> {
  // Before the body is touched: `req.formData()` buffers the whole request. Content-Length is the sender's claim,
  // enough here, since the real limit still applies once the bytes are counted.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes + envelopeBytes) {
    return { ok: false, res: tooLarge() };
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return { ok: false, res: fail(400, "request.expectedMultipart") };
  }

  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, res: fail(400, "request.noFile") };
  if (file.size === 0 || file.size > maxBytes) return { ok: false, res: tooLarge() };
  return { ok: true, file };
}
