// A document's words as lines, and the folding every comparison here goes through. Pure.
import type { DocWord } from "@/lib/server/pdf-text";

export type { DocWord };

/** Lowercase, without diacritics and with OCR's look-alikes evened out, for comparing labels. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** A printed line: its words left to right (indices into the document's words), on one page. */
export interface Line {
  page: number;
  words: number[];
  y0: number;
  y1: number;
}

/**
 * The words as lines. Words come with the line of the text they were read on; a line holds them left to right. Lines
 * are in reading order already (the text layer's, or the OCR's top to bottom).
 */
export function linesOf(words: readonly DocWord[]): Line[] {
  const by = new Map<number, number[]>();
  words.forEach((w, i) => {
    const l = by.get(w.line);
    if (l) l.push(i);
    else by.set(w.line, [i]);
  });
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, ws]) => {
      ws.sort((a, b) => words[a]!.x0 - words[b]!.x0);
      return {
        page: words[ws[0]!]!.page,
        words: ws,
        y0: Math.min(...ws.map((i) => words[i]!.y0)),
        y1: Math.max(...ws.map((i) => words[i]!.y1)),
      };
    });
}

/** How wide one character is on a word, in shares of the page's width. */
export function charWidth(w: DocWord): number {
  return (w.x1 - w.x0) / Math.max(1, w.text.length);
}

/** The median of some numbers, 0 for none. */
export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1]!;
}
