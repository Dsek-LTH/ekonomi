// Reading one uploaded document off a multipart request: size limits, file type check and image
// normalisation. Shared by the receipt upload (api/expenses/[id]/receipts) and the levfaktura routes.
import "server-only";

import type { NextResponse } from "next/server";
import { readFormFile } from "@/lib/api/form-file";
import { fail } from "@/lib/api/guard";
import { SNIFF_BYTES, sniffReceiptType } from "@/lib/domain/file-type";
import { isNormalisableImage, normaliseImage, normalisedName } from "@/lib/server/images";

// Generous limit on the original upload. Images get downscaled on the server.
const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

export interface ReadDocument {
  body: Buffer;
  filename: string;
  mimeType: string;
  byteSize: number;
}

/**
 * The file in the form's "file" field, ready to store, or the response saying why not. Images are normalised (HEIC to
 * JPEG, EXIF-rotated, downscaled, PNG when see-through). A PDF is as sent.
 */
export async function readDocumentUpload(
  req: Request,
): Promise<{ ok: true; doc: ReadDocument } | { ok: false; res: NextResponse }> {
  const read = await readFormFile(req, {
    maxBytes: MAX_BYTES,
    tooLarge: () => fail(413, "receipt.sizeRange", { values: { max: MAX_BYTES } }),
  });
  if (!read.ok) return read;
  const { file } = read;

  // What the file is, from its first bytes. `file.type` is the client's claim, used only for the error message.
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const fileType = sniffReceiptType(head);
  if (!fileType) {
    return {
      ok: false,
      res: fail(415, "receipt.unsupportedType", { values: { type: file.type || "?" } }),
    };
  }

  const original = Buffer.from(await file.arrayBuffer());
  if (!isNormalisableImage(fileType)) {
    return {
      ok: true,
      doc: { body: original, filename: file.name, mimeType: fileType, byteSize: file.size },
    };
  }

  let normalised;
  try {
    normalised = await normaliseImage(original);
  } catch {
    return { ok: false, res: fail(422, "receipt.unreadable") };
  }
  return {
    ok: true,
    doc: {
      body: normalised.full,
      filename: normalisedName(file.name, normalised.mimeType),
      mimeType: normalised.mimeType,
      byteSize: normalised.full.length,
    },
  };
}
