// Where something read off a document is printed on it, to mark it there in the viewer (components/receipt): a
// receipt line on the delivery sheet, a field on a levfaktura. Built from the boxes of the lines it was read from,
// as the PDF's text layer (lib/server/pdf-text.ts) or the OCR service gives them.
import type { DocWord, PdfBox } from "@/lib/server/pdf-text";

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

/**
 * The mark for some words (indices into a document's words, lib/server/pdf-text.ts `DocWord`): only them, not the
 * lines they stand on. Each line they are on is a row, its outline the words' own corners where a photo gave them.
 * On the page of the first word. Null for no words.
 */
export function markOfWords(at: readonly number[], words: readonly DocWord[]): DocumentMark | null {
  const first = words[at[0] ?? -1];
  if (!first) return null;
  const ws = at.map((i) => words[i]!).filter((w) => w && w.page === first.page);
  // By the corners where there are any: on a photo lying on its side the word's box is not on the page as shown.
  const corners = ws.flatMap(
    (w): [number, number][] =>
      w.corners ?? [
        [w.x0, w.y0],
        [w.x1, w.y1],
      ],
  );
  const rows = new Map<number, DocWord[]>();
  for (const w of ws) rows.set(w.line, [...(rows.get(w.line) ?? []), w]);
  return {
    page: first.page,
    x0: Math.min(...corners.map((c) => c[0])),
    y0: Math.min(...corners.map((c) => c[1])),
    x1: Math.max(...corners.map((c) => c[0])),
    y1: Math.max(...corners.map((c) => c[1])),
    rows: [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, line]) => {
        line.sort((a, b) => a.x0 - b.x0);
        return {
          top: line.flatMap((w) =>
            w.corners
              ? [w.corners[0]!, w.corners[1]!]
              : ([
                  [w.x0, w.y0],
                  [w.x1, w.y0],
                ] as [number, number][]),
          ),
          bottom: line.flatMap((w) =>
            w.corners
              ? [w.corners[3]!, w.corners[2]!]
              : ([
                  [w.x0, w.y1],
                  [w.x1, w.y1],
                ] as [number, number][]),
          ),
        };
      }),
  };
}
