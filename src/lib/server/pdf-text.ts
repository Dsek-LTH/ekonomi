// A PDF's text layer as lines in reading order, for the invoice prefill (lib/domain/invoice-extract). Runs
// pdfjs on the server with its worker handed over through `globalThis.pdfjsWorker` (a server has no Worker
// to start; the import also makes the standalone build trace the file). Best effort throughout.
import "server-only";

// How much of a PDF is read. Every page of one this long (a text layer is read in milliseconds a page). Of a longer
// one the first pages, where the header is, and the last, where an invoice of many rows prints its total.
const ALL_PAGES = 12;
const HEAD_PAGES = 3;
const TAIL_PAGES = 2;

/** The pages read of a PDF of `count` pages, numbered from 1. */
export function pagesToRead(count: number, all = ALL_PAGES): number[] {
  const every = Array.from({ length: count }, (_, i) => i + 1);
  if (count <= all) return every;
  return [...every.slice(0, HEAD_PAGES), ...every.slice(-TAIL_PAGES)];
}

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let loaded: Promise<PdfJs> | null = null;

function pdfjs(): Promise<PdfJs> {
  loaded ??= (async () => {
    // @ts-expect-error The worker ships without types. Nothing is read off it
    // here, pdfjs takes it whole.
    const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    return import("pdfjs-dist/legacy/build/pdf.mjs");
  })();
  return loaded;
}

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** Where a line is printed: its page (from 0) and its box, as shares of the page's width and height from the top left. */
export interface PdfBox {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /**
   * The top and bottom edges of its words, left to right, in the same shares, where they are not the box's own (a
   * line on a crooked photo). A PDF's lines are straight and have none.
   */
  outline?: { top: [number, number][]; bottom: [number, number][] };
  /**
   * Where each piece of a PDF line's text is across the page: the characters it holds in the line's text (`start` to
   * `end`) and its left and right edges, in the same shares. A row joins every column on its baseline, so this is how
   * one part of it (a label and its value) is told from the rest (lib/document-marks.ts, `narrowed`).
   */
  spans?: { start: number; end: number; x0: number; x1: number }[];
}

/**
 * One word of a document's text and where it is: its page (from 0), its box as shares of the page from the top left,
 * how sure the reader was (1 for a PDF's own text), and for a word read off a photo its four corners (top left, top
 * right, bottom right, bottom left), since a crooked photo's words are not upright boxes. `line` is the line of the
 * text it is on (by index), and `start` where on that line's text it begins.
 */
export interface DocWord {
  text: string;
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  score: number;
  line: number;
  start: number;
  corners?: [number, number][];
}

/**
 * A line's pieces split into words, each piece's width shared out by characters (a PDF gives no more than that).
 * Some PDFs hand their text over a few letters at a time ("202", "5", "-", "09"), and the line's text has a space
 * between every piece. Pieces closer than a third of a character are one word again, by where they are printed.
 */
export function wordsOfRow(text: string, box: PdfBox, line: number): DocWord[] {
  const out: DocWord[] = [];
  let glued = false;
  for (const span of box.spans ?? [{ start: 0, end: text.length, x0: box.x0, x1: box.x1 }]) {
    const per = (span.x1 - span.x0) / Math.max(1, span.end - span.start);
    const piece = text.slice(span.start, span.end);
    const prev = out[out.length - 1];
    let first = true;
    for (const m of piece.matchAll(/\S+/g)) {
      const start = span.start + m.index!;
      const x0 = span.x0 + per * (start - span.start);
      const x1 = span.x0 + per * (start - span.start + m[0].length);
      if (first && prev && glued && m.index === 0 && x0 - prev.x1 < per / 3) {
        prev.text += m[0];
        prev.x1 = x1;
      } else {
        out.push({
          text: m[0],
          page: box.page,
          x0,
          x1,
          y0: box.y0,
          y1: box.y1,
          score: 1,
          line,
          start,
        });
      }
      first = false;
    }
    // The next piece may join this one's last word only if this piece ends in it.
    glued = /\S$/.test(piece);
  }
  return withAccents(out);
}

const ACCENTS: Record<string, string> = {
  "\u00a8": "\u0308",
  "\u02da": "\u030a",
  "\u00b4": "\u0301",
  "`": "\u0300",
};

/**
 * Letters a PDF prints as an accent set over a letter, as LaTeX does: "F ¨orfallodatum" is "Förfallodatum". The accent
 * is put back on its letter, and a word that starts with one joins the word before it when they touch.
 */
function withAccents(words: DocWord[]): DocWord[] {
  if (!words.some((w) => /[\u00a8\u02da\u00b4`]/.test(w.text))) return words;
  const compose = (t: string) =>
    t.replace(/[\u00a8\u02da\u00b4`]([A-Za-z])/g, (_, c: string, at: number, all: string) =>
      at === 0 && all.length === 1 ? _ : (c + ACCENTS[_[0]!]!).normalize("NFC"),
    );
  const out: DocWord[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    const char = (w.x1 - w.x0) / Math.max(1, w.text.length);
    if (prev && /^[\u00a8\u02da\u00b4`][A-Za-z]/.test(w.text) && w.x0 - prev.x1 < char * 1.5) {
      prev.text = compose(prev.text + w.text);
      prev.x1 = w.x1;
      continue;
    }
    out.push({ ...w, text: compose(w.text) });
  }
  return out;
}

/** The text of the first pages, one string per printed line, top to bottom (items grouped by baseline). */
export async function pdfLines(bytes: Uint8Array): Promise<string[]> {
  return (await pdfRows(bytes)).map((r) => r.text);
}

/**
 * Whether a PDF is a scan with a text layer laid over it by the scanner's own OCR: its first page draws its text
 * invisibly (render mode 3) over a picture. That text can be poor, so it is read by our OCR too.
 */
export async function pdfHasHiddenText(bytes: Uint8Array): Promise<boolean> {
  try {
    const { getDocument, OPS, VerbosityLevel } = await pdfjs();
    const doc = await getDocument({
      data: new Uint8Array(bytes),
      // Only the drawing operators are wanted: fonts it cannot find are no matter.
      verbosity: VerbosityLevel.ERRORS,
      disableFontFace: true,
      isEvalSupported: false,
      useSystemFonts: false,
    }).promise;
    const page = await doc.getPage(1);
    const ops = await page.getOperatorList();
    await doc.destroy();
    let hidden = false;
    let picture = false;
    ops.fnArray.forEach((fn, i) => {
      if (fn === OPS.setTextRenderingMode && ops.argsArray[i]?.[0] === 3) hidden = true;
      if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) picture = true;
    });
    return hidden && picture;
  } catch {
    return false;
  }
}

/** The same lines, each with where it is printed (for marking a receipt's lines on it, stock/[stock]/delivery). */
export async function pdfRows(bytes: Uint8Array): Promise<{ text: string; box: PdfBox }[]> {
  try {
    const { getDocument } = await pdfjs();
    const doc = await getDocument({
      data: new Uint8Array(bytes),
      // No fonts fetched, nothing evaluated.
      disableFontFace: true,
      isEvalSupported: false,
      useSystemFonts: false,
    }).promise;
    const out: { text: string; box: PdfBox }[] = [];
    for (const p of pagesToRead(doc.numPages)) {
      const page = await doc.getPage(p);
      const { width: pw, height: ph } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = (content.items as TextItem[]).filter(
        (i) => typeof i.str === "string" && i.str.trim(),
      );
      const rows: { y: number; parts: { x: number; s: string; w: number; h: number }[] }[] = [];
      for (const it of items) {
        const [x, y] = [it.transform[4], it.transform[5]];
        const part = { x, s: it.str, w: it.width, h: it.height || Math.abs(it.transform[3]) };
        const row = rows.find((r) => Math.abs(r.y - y) < 2);
        if (row) row.parts.push(part);
        else rows.push({ y, parts: [part] });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        const parts = r.parts.sort((a, b) => a.x - b.x);
        const h = Math.max(...parts.map((q) => q.h));
        const text = parts
          .map((part) => part.s)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        // Each part found in the joined text in turn, as it was put there (spaces collapsed the same way).
        const spans: NonNullable<PdfBox["spans"]> = [];
        let from = 0;
        for (const q of parts) {
          const piece = q.s.replace(/\s+/g, " ").trim();
          const start = piece ? text.indexOf(piece, from) : -1;
          if (start < 0) continue;
          from = start + piece.length;
          spans.push({ start, end: from, x0: q.x / pw, x1: (q.x + q.w) / pw });
        }
        // PDF space counts up from the bottom. The box counts down from the top, as the page is drawn.
        out.push({
          text,
          box: {
            spans,
            page: p - 1,
            x0: Math.min(...parts.map((q) => q.x)) / pw,
            x1: Math.max(...parts.map((q) => q.x + q.w)) / pw,
            y0: (ph - r.y - h) / ph,
            // A little under the baseline, for the letters that hang below it.
            y1: (ph - r.y + h * 0.35) / ph,
          },
        });
      }
    }
    await doc.destroy();
    return out;
  } catch (err) {
    console.warn("[pdf-text] could not read text layer", err);
    return [];
  }
}
