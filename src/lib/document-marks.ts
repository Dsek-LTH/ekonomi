// Where something read off a document is printed on it, to mark it there in the viewer (components/receipt): a
// receipt line on the delivery sheet, a field on a levfaktura. Built from the boxes of the lines it was read from,
// as the PDF's text layer (lib/server/pdf-text.ts) or the OCR service gives them.
import type { PdfBox } from "@/lib/server/pdf-text";

/** One printed line's outline: the top and bottom edges of its words, left to right, as shares of the page. */
export interface MarkRow {
  top: [number, number][];
  bottom: [number, number][];
}

/** Where something is: the box around it, and the outline of each of its printed lines, top to bottom. */
export interface DocumentMark {
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  rows: MarkRow[];
}

/** A printed line's outline, or its box's when it has none (a PDF's lines are straight). */
export function rowOf(b: PdfBox): MarkRow {
  return (
    b.outline ?? {
      top: [
        [b.x0, b.y0],
        [b.x1, b.y0],
      ],
      bottom: [
        [b.x0, b.y1],
        [b.x1, b.y1],
      ],
    }
  );
}

/**
 * The part of a line's box that holds characters `from` to `to` of its text, where the box says where its pieces are
 * (a PDF's, `PdfBox.spans`): a label and its value, not every column on the same baseline. Within a piece the
 * characters are taken as even in width. The box as it is otherwise.
 */
export function narrowed(box: PdfBox, [from, to]: [number, number]): PdfBox {
  if (!box.spans?.length) return box;
  let x0 = Infinity;
  let x1 = -Infinity;
  for (const s of box.spans) {
    if (s.end <= from || s.start >= to) continue;
    const per = (s.x1 - s.x0) / Math.max(1, s.end - s.start);
    x0 = Math.min(x0, s.x0 + per * Math.max(0, from - s.start));
    x1 = Math.max(x1, s.x0 + per * (Math.min(to, s.end) - s.start));
  }
  return x0 < x1 ? { ...box, x0, x1, spans: undefined } : box;
}

/** The mark for some lines of text, on the page the first of them is on. Null when none of them has a box. */
export function markOf(rows: number[], at: (PdfBox | undefined)[]): DocumentMark | null {
  const found = rows.flatMap((r) => (at[r] ? [at[r]] : []));
  const page = found[0]?.page;
  const same = found.filter((b) => b.page === page);
  if (same.length === 0) return null;
  return {
    page: page!,
    x0: Math.min(...same.map((b) => b.x0)),
    y0: Math.min(...same.map((b) => b.y0)),
    x1: Math.max(...same.map((b) => b.x1)),
    y1: Math.max(...same.map((b) => b.y1)),
    rows: same.map(rowOf),
  };
}
