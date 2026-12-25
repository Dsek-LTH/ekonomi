// A photographed receipt, or a scanned or photographed levfaktura (lib/server/invoice-prefill.ts), read by our own
// OCR service (docker/ocr, run beside ekonomi on the cluster at OCR_URL). No document goes to an outside service. The
// OCR (PaddleOCR's models on ONNX Runtime) reads the text, which is parsed here like a PDF's. A line that does not add
// up is flagged for a person, never guessed at.
import "server-only";

import { normaliseImage } from "@/lib/server/images";
import { parseReceipt, type Receipt } from "@/lib/stock/receipt";
import type { DocWord, PdfBox } from "@/lib/server/pdf-text";
import type { ReadStep } from "@/lib/receipt-read-steps";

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

/**
 * What the OCR service read: its text lines, top to bottom and page by page, where each is, and each line's words
 * (empty from a service from before it gave them).
 */
export type OcrRead =
  | { ok: true; lines: string[]; boxes: PdfBox[]; words: DocWord[] }
  | { ok: false; reason: "off" | "notImage" | "down" };

/**
 * A document through the OCR service: a JPEG made by `normaliseImage`, or a scanned PDF, which the service draws page
 * by page (docker/ocr/server.py). Never anywhere else.
 */
export async function ocrDocument(
  body: Uint8Array,
  contentType: "image/jpeg" | "application/pdf",
  onStep?: (step: ReadStep) => void,
): Promise<OcrRead> {
  if (!ocrUrl()) return { ok: false, reason: "off" };
  try {
    const post = (path: string) =>
      fetch(`${ocrUrl()}${path}`, {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
    let answer: OcrAnswer;
    if (onStep) {
      let res = await post("/read?progress=1");
      // A service from before the steps knows only /read.
      if (res.status === 404) res = await post("/read");
      if (!res.ok) {
        console.warn(`[receipt-ocr] /read answered ${res.status}`);
        return { ok: false, reason: res.status === 415 ? "notImage" : "down" };
      }
      const streamed = res.headers.get("content-type")?.startsWith("application/x-ndjson")
        ? await followSteps(res, onStep)
        : ((await res.json()) as OcrAnswer);
      if (streamed === "notImage" || streamed === "down") return { ok: false, reason: streamed };
      answer = streamed;
    } else {
      const res = await post("/read");
      if (res.status === 415) return { ok: false, reason: "notImage" };
      if (!res.ok) {
        console.warn(`[receipt-ocr] /read answered ${res.status}`);
        return { ok: false, reason: "down" };
      }
      answer = (await res.json()) as OcrAnswer;
    }
    return readOf(answer);
  } catch (e) {
    console.warn(`[receipt-ocr] /read failed: ${failure(e)}`);
    return { ok: false, reason: "down" };
  }
}

/** The service's answer to /read. */
interface OcrAnswer {
  text: string;
  boxes?: [number, number, number, number][];
  outlines?: { top: [number, number][]; bottom: [number, number][] }[];
  words?: { t: string; s: number; q: [number, number][] }[][];
  pages?: number[];
  /** How far each line's page was turned clockwise to be read: 0, 90 or 270. None from an older service. */
  turns?: number[];
}

/** A place on the page as sent, as the place on the page turned clockwise by `turn`, the way its text reads. */
function turned([x, y]: [number, number], turn: number): [number, number] {
  if (turn === 90) return [1 - y, x];
  if (turn === 270) return [y, 1 - x];
  return [x, y];
}

/** The service's steps by its own names, as ours (lib/receipt-read-steps.ts). */
const SERVICE_STEPS: Record<string, ReadStep["step"]> = {
  decoded: "ocrDecoded",
  pages: "ocrPages",
  render: "ocrRender",
  queued: "ocrQueued",
  read: "ocrRead",
  found: "ocrFound",
  turn: "ocrTurn",
  paper: "ocrPaper",
  lines: "ocrLines",
};

/** /read?progress=1: each step passed on as it comes, then the answer. */
async function followSteps(
  res: Response,
  onStep: (step: ReadStep) => void,
): Promise<OcrAnswer | "notImage" | "down"> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffered += value;
    let nl: number;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as {
        stage?: string;
        result?: OcrAnswer;
        error?: string;
      } & Record<string, unknown>;
      if (msg.result) return msg.result;
      if (msg.error) {
        console.warn(`[receipt-ocr] /read failed: ${msg.error}`);
        return msg.error === "not an image or a PDF" ? "notImage" : "down";
      }
      const step = msg.stage ? SERVICE_STEPS[msg.stage] : undefined;
      if (step) {
        const rest: Record<string, unknown> = { ...msg };
        delete rest.stage;
        onStep({ ...rest, step } as ReadStep);
      }
    }
    if (done) return "down";
  }
}

/** The service's answer as lines, boxes and words. Exported for its test. */
export function readOf(answer: OcrAnswer): Extract<OcrRead, { ok: true }> {
  const { text, boxes = [], outlines = [], words = [], pages = [], turns = [] } = answer;
  const lines = text === "" ? [] : text.split("\n");
  return {
    ok: true,
    lines,
    words: words.flatMap((ws, line) => {
      // The line's text is its boxes' texts joined by spaces, and a box's words are its text split, so each word
      // is found in the line in turn.
      let from = 0;
      return ws.map((w) => {
        const at = lines[line]?.indexOf(w.t, from) ?? -1;
        const start = at < 0 ? from : at;
        from = start + w.t.length;
        // The box as the text reads, for what is found by place (a line's words left to right). The corners stay on
        // the page as it was sent, which is what the viewer shows and marks.
        const upright = w.q.map((p) => turned(p, turns[line] ?? 0));
        const xs = upright.map((p) => p[0]);
        const ys = upright.map((p) => p[1]);
        return {
          text: w.t,
          page: pages[line] ?? 0,
          x0: Math.min(...xs),
          y0: Math.min(...ys),
          x1: Math.max(...xs),
          y1: Math.max(...ys),
          score: w.s,
          line,
          start,
          corners: w.q,
        };
      });
    }),
    boxes: boxes.map(([x0, y0, x1, y1], i) => ({
      page: pages[i] ?? 0,
      x0,
      y0,
      x1,
      y1,
      outline: outlines[i],
    })),
  };
}

export async function readReceiptPhoto(
  upload: Buffer,
  onStep?: (step: ReadStep) => void,
): Promise<PhotoRead> {
  if (!ocrUrl()) return { ok: false, reason: "off" };

  // HEIC from an iPhone becomes JPEG, the camera's rotation is applied and the size capped, as for any receipt: 3000 px,
  // which is also the most the service reads (docker/ocr/server.py). On a 5712 px iPhone photo the reader found 9 of 9
  // lines at 3000 px and 7 at 2000.
  let image: Buffer;
  onStep?.({ step: "prepare" });
  try {
    image = (await normaliseImage(upload)).full;
  } catch {
    return { ok: false, reason: "notImage" };
  }
  onStep?.({ step: "prepared", bytes: image.length });
  onStep?.({ step: "ocrSend", bytes: image.length });
  const read = await ocrDocument(image, "image/jpeg", onStep);
  if (!read.ok) return read;
  return { ok: true, receipt: parseReceipt(read.lines.join("\n")), boxes: read.boxes };
}
