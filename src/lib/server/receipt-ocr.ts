// A photographed receipt read by our own OCR service (docker/ocr, run beside ekonomi on the cluster at OCR_URL). No
// receipt goes to an outside service. The OCR (PaddleOCR's models on ONNX Runtime) reads the text, which is parsed
// here like a PDF's. A line that does not add up is flagged for a person, never guessed at.
import "server-only";

import { normaliseImage } from "@/lib/server/images";
import { parseReceipt, type Receipt } from "@/lib/stock/receipt";
import type { PdfBox } from "@/lib/server/pdf-text";

/** Where the lines came from: a PDF's text or the OCR's. */
export type ReceiptSource = "pdf" | "ocr";

export type PhotoRead =
  | {
      ok: true;
      receipt: Receipt;
      /** Where each line of the OCR's text is on the photo (page 0), as shares of it. Empty from an older service. */
      boxes: PdfBox[];
    }
  | { ok: false; reason: "off" | "notImage" | "down" };

export function ocrUrl(): string | undefined {
  return process.env.OCR_URL?.replace(/\/$/, "") || undefined;
}

/**
 * The OCR takes a receipt a second or two on the cluster. This allows for a few queued ahead of it, and stays under
 * the minute dsek's edge proxy waits on a quiet connection (dumbo-m, ansible-scripts/haproxy_okd_setup).
 */
const READ_TIMEOUT_MS = 45_000;

/** Why a call failed, for the log: the error's name and code, never what the receipt said. */
function failure(e: unknown): string {
  if (!(e instanceof Error)) return "unknown";
  const code = (e.cause as { code?: string } | undefined)?.code;
  return code ? `${e.name} (${code})` : e.name;
}

export async function readReceiptPhoto(upload: Buffer): Promise<PhotoRead> {
  if (!ocrUrl()) return { ok: false, reason: "off" };

  // HEIC from an iPhone becomes JPEG, the camera's rotation is applied and the size capped, as for any receipt: 3000 px,
  // which is also the most the service reads (docker/ocr/server.py). On a 5712 px iPhone photo the reader found 9 of 9
  // lines at 3000 px and 7 at 2000.
  let image: Buffer;
  try {
    image = (await normaliseImage(upload)).full;
  } catch {
    return { ok: false, reason: "notImage" };
  }

  try {
    const res = await fetch(`${ocrUrl()}/read`, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: new Uint8Array(image),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (res.status === 415) return { ok: false, reason: "notImage" };
    if (!res.ok) {
      console.warn(`[receipt-ocr] /read answered ${res.status}`);
      return { ok: false, reason: "down" };
    }
    const {
      text,
      boxes = [],
      outlines = [],
    } = (await res.json()) as {
      text: string;
      boxes?: [number, number, number, number][];
      outlines?: { top: [number, number][]; bottom: [number, number][] }[];
    };
    return {
      ok: true,
      receipt: parseReceipt(text),
      boxes: boxes.map(([x0, y0, x1, y1], i) => ({
        page: 0,
        x0,
        y0,
        x1,
        y1,
        outline: outlines[i],
      })),
    };
  } catch (e) {
    console.warn(`[receipt-ocr] /read failed: ${failure(e)}`);
    return { ok: false, reason: "down" };
  }
}
