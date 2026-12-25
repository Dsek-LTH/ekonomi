// How a document in the Inkorg is told in words, in its own list and in the picker on a new levfaktura.
import type { InboxDocument } from "@/lib/data/invoice-inbox";

/** The file's type, as its extension is commonly written: PDF, JPG. */
export function fileType(d: InboxDocument): string {
  const known: Record<string, string> = {
    "application/pdf": "PDF",
    "image/jpeg": "JPG",
    "image/png": "PNG",
    "image/webp": "WEBP",
    "image/heic": "HEIC",
    "image/heif": "HEIF",
  };
  return known[d.mimeType] ?? d.filename.split(".").pop()?.toUpperCase() ?? "-";
}

/** Who sent it: the forwarder of the mail, or whoever uploaded it. */
export const senderOf = (d: InboxDocument) => d.fromName ?? d.fromAddress;
