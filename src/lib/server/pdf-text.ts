// A PDF's text layer as lines in reading order, for the invoice prefill (lib/domain/invoice-text.ts). Runs
// pdfjs on the server with its worker handed over through `globalThis.pdfjsWorker` (a server has no Worker
// to start; the import also makes the standalone build trace the file). Best effort throughout.
import "server-only";

// How much of a PDF is read: an invoice's fields are on its first page or two.
const MAX_PAGES = 3;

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
}

/** The text of the first pages, one string per printed line, top to bottom (items grouped by baseline). */
export async function pdfLines(bytes: Uint8Array): Promise<string[]> {
  return (await pdfRows(bytes)).map((r) => r.text);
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
    for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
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
        // PDF space counts up from the bottom. The box counts down from the top, as the page is drawn.
        out.push({
          text: parts
            .map((part) => part.s)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim(),
          box: {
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
