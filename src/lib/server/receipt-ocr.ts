// A photographed receipt read by our own OCR service (docker/ocr, run beside ekonomi on the cluster at OCR_URL). No
// receipt goes to an outside service. The OCR (PaddleOCR's models on ONNX Runtime) reads the text, which is parsed
// here like a PDF's. Only a receipt whose lines do not meet its printed total goes on to the vision model, and its
// answer is taken only if its lines do: a vision model can invent a line that looks right, and the printed total is
// what shows it.
import "server-only";

import { normaliseImage } from "@/lib/server/images";
import {
  parseReceipt,
  receiptFromVision,
  type Receipt,
  type VisionAnswer,
} from "@/lib/stock/receipt";

/** Where the lines came from: a PDF's text, the OCR's text, or the vision model. */
export type ReceiptSource = "pdf" | "ocr" | "vision";

export type PhotoRead =
  | { ok: true; receipt: Receipt; source: Exclude<ReceiptSource, "pdf"> }
  | { ok: false; reason: "off" | "notImage" | "down" };

export function ocrUrl(): string | undefined {
  return process.env.OCR_URL?.replace(/\/$/, "") || undefined;
}

/** The OCR takes a receipt a second or two on the cluster, the vision model about 45 s, and longer while it loads
 * or while another receipt is ahead in the queue. Together under the Route's timeout (dumbo-m, 8 minutes). */
const READ_TIMEOUT_MS = 180_000;
const VISION_TIMEOUT_MS = 240_000;

async function post(path: string, image: Buffer, timeoutMs: number): Promise<Response> {
  return fetch(`${ocrUrl()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: new Uint8Array(image),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Why a call failed, for the log: the error's name and code, never what the receipt said. */
function failure(e: unknown): string {
  if (!(e instanceof Error)) return "unknown";
  const code = (e.cause as { code?: string } | undefined)?.code;
  return code ? `${e.name} (${code})` : e.name;
}

export async function readReceiptPhoto(upload: Buffer): Promise<PhotoRead> {
  if (!ocrUrl()) return { ok: false, reason: "off" };

  // HEIC from an iPhone becomes JPEG, the camera's rotation is applied and the size capped, as for any receipt.
  let image: Buffer;
  try {
    image = (await normaliseImage(upload)).full;
  } catch {
    return { ok: false, reason: "notImage" };
  }

  let text: string;
  try {
    const res = await post("/read", image, READ_TIMEOUT_MS);
    if (res.status === 415) return { ok: false, reason: "notImage" };
    if (!res.ok) {
      console.warn(`[receipt-ocr] /read answered ${res.status}`);
      return { ok: false, reason: "down" };
    }
    text = ((await res.json()) as { text: string }).text;
  } catch (e) {
    console.warn(`[receipt-ocr] /read failed: ${failure(e)}`);
    return { ok: false, reason: "down" };
  }
  const read = parseReceipt(text);
  if (read.balanced) return { ok: true, receipt: read, source: "ocr" };

  // The vision model, for a receipt the text did not settle. Any failure here leaves the text's reading, which a
  // person then checks line by line.
  try {
    const res = await post("/vision", image, VISION_TIMEOUT_MS);
    if (res.ok) {
      const seen = receiptFromVision((await res.json()) as VisionAnswer, read.date);
      if (seen.balanced) return { ok: true, receipt: seen, source: "vision" };
    } else {
      console.warn(`[receipt-ocr] /vision answered ${res.status}`);
    }
  } catch (e) {
    // Down, busy or too slow: the text's reading stands.
    console.warn(`[receipt-ocr] /vision failed: ${failure(e)}`);
  }
  return { ok: true, receipt: read, source: "ocr" };
}
