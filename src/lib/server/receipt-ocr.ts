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

/** A photo's text read and parsed, with the normalised image kept for the vision model. */
export type PhotoText =
  { ok: true; image: Buffer; read: Receipt } | { ok: false; reason: "off" | "notImage" | "down" };

export function ocrUrl(): string | undefined {
  return process.env.OCR_URL?.replace(/\/$/, "") || undefined;
}

/** The OCR takes a receipt a second or two on the cluster, the vision model about 45 s, and longer while it loads
 * or while another receipt is ahead in the queue. A long receipt took 95 s. Past 150 s the OCR's reading is shown.
 * Together under the Route's timeout (dumbo-m, 8 minutes). */
const READ_TIMEOUT_MS = 180_000;
const VISION_TIMEOUT_MS = 150_000;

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

/** The OCR's reading of a photo. Fast (a second or two), and where every failure a person should hear of happens. */
export async function readPhotoText(upload: Buffer): Promise<PhotoText> {
  if (!ocrUrl()) return { ok: false, reason: "off" };

  // HEIC from an iPhone becomes JPEG, the camera's rotation is applied and the size capped, as for any receipt.
  let image: Buffer;
  try {
    image = (await normaliseImage(upload)).full;
  } catch {
    return { ok: false, reason: "notImage" };
  }

  try {
    const res = await post("/read", image, READ_TIMEOUT_MS);
    if (res.status === 415) return { ok: false, reason: "notImage" };
    if (!res.ok) {
      console.warn(`[receipt-ocr] /read answered ${res.status}`);
      return { ok: false, reason: "down" };
    }
    const { text } = (await res.json()) as { text: string };
    return { ok: true, image, read: parseReceipt(text) };
  } catch (e) {
    console.warn(`[receipt-ocr] /read failed: ${failure(e)}`);
    return { ok: false, reason: "down" };
  }
}

/**
 * The vision model's reading of a photo the OCR did not settle, taken only if it balances. Never fails: down, busy,
 * too slow or unbalanced, the OCR's reading stands, for a person to check line by line. Slow (most of a minute).
 */
export async function visionOrRead(
  image: Buffer,
  read: Receipt,
): Promise<{ receipt: Receipt; source: Exclude<ReceiptSource, "pdf"> }> {
  try {
    const res = await post("/vision", image, VISION_TIMEOUT_MS);
    if (res.ok) {
      const seen = receiptFromVision((await res.json()) as VisionAnswer, read.date);
      if (seen.balanced) return { receipt: seen, source: "vision" };
    } else {
      console.warn(`[receipt-ocr] /vision answered ${res.status}`);
    }
  } catch (e) {
    console.warn(`[receipt-ocr] /vision failed: ${failure(e)}`);
  }
  return { receipt: read, source: "ocr" };
}
