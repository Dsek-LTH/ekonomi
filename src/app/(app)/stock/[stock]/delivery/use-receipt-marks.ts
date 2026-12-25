"use client";

import { useState } from "react";
import type { ViewerMark } from "@/components/receipt/receipt-viewer";
import { seriesColor } from "@/lib/ui/chart-colors";
import { ALCOHOL_FREE, SKIP, type HeldReceipt } from "./draft";

/** The date's mark on the receipt, and its field's: a key no product or line can have (those are ids and `line:i`). */
export const DATE_KEY = "date";
/** Ink, which none of the lines' colours is (lib/ui/chart-colors has a pink), so the date never reads as a product. */
export const DATE_COLOUR = "var(--color-foreground)";

// Each receipt line gets a colour by its place on the receipt, so two lines one after the other never share one. A
// sheet row takes the colour of its first line (a product on several lines is one colour), and a waiting line shows
// its own beside it. The lines are marked in their colour on the receipt, so the two can be read against each
// other. Pointing at a row (or a waiting line) picks its marks out. Lines skipped, and lines the reader could not
// place, are not marked.
export function useReceiptMarks(receipt: HeldReceipt | null, occurredAt: string) {
  const lineColour = (i: number): string => {
    const id = receipt?.chosen[i];
    return seriesColor(id && id !== SKIP && id !== ALCOHOL_FREE ? receipt!.chosen.indexOf(id) : i);
  };
  const colourOf = (id: string): string | null => {
    const first = receipt ? receipt.chosen.indexOf(id) : -1;
    return first < 0 ? null : seriesColor(first);
  };
  const [pointed, setPointed] = useState<string | null>(null);
  const waitKey = (i: number) => `line:${i}`;
  const pointing = (key: string) => ({
    onMouseEnter: () => setPointed(key),
    onMouseLeave: () => setPointed((p) => (p === key ? null : p)),
  });
  /**
   * Pointing at a line on the receipt picks out its row (scrolled to, if it is out of sight) and its marks. The rows
   * carry a scroll margin (`scroll-my-24`), so one scrolled to stops clear of the edge and of the bar stuck to the
   * bottom, with its neighbours in sight.
   */
  const hoverLine = (key: string) => (over: boolean) => {
    if (!over) return setPointed((p) => (p === key ? null : p));
    setPointed(key);
    document
      .querySelector(`[data-mark="${key}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  /** A row's own background while it or its lines are pointed at: a wash of its colour, as its marks have. */
  const lit = (key: string, colour: string | null): React.CSSProperties | undefined =>
    pointed === key && colour
      ? { background: `color-mix(in srgb, ${colour} 14%, transparent)` }
      : undefined;
  const marks: ViewerMark[] = receipt
    ? receipt.read.lines.flatMap((_, i) => {
        const box = receipt.read.boxes?.[i];
        const id = receipt.chosen[i]!;
        if (!box || id === SKIP) return [];
        const key = id === "" || id === ALCOHOL_FREE ? waitKey(i) : id;
        return [
          {
            key: String(i),
            ...box,
            color: lineColour(i),
            strong: pointed === key,
            onHover: hoverLine(key),
          },
        ];
      })
    : [];
  // Lines among the products with an amount that the reader could not make out as one: marked grey, so what is
  // missing from the sheet can be found and added by hand.
  const missed = receipt?.read.missedBoxes ?? [];
  marks.push(
    ...missed.map((box, i) => ({
      key: `missed:${i}`,
      ...box,
      color: "var(--color-muted)",
    })),
  );
  // Where the date was read, while the date field still holds it: pointing at the field picks it out on the receipt,
  // and pointing at it there lights the field.
  const dateBox =
    receipt && receipt.read.dateBox && receipt.read.date === occurredAt
      ? receipt.read.dateBox
      : null;
  if (dateBox) {
    marks.push({
      key: DATE_KEY,
      ...dateBox,
      color: DATE_COLOUR,
      strong: pointed === DATE_KEY,
      onHover: hoverLine(DATE_KEY),
    });
  }

  return { marks, missed, dateBox, lineColour, colourOf, waitKey, lit, pointing };
}

export type ReceiptMarks = ReturnType<typeof useReceiptMarks>;
