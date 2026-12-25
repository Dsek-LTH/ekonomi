import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { markOfWords } from "@/lib/document-marks";
import { readOf } from "./receipt-ocr";

/** "Kaffe 49,90" on a page turned `turn` clockwise to be read, its corners as the service gives them: as sent. */
const answer = (turn: number, kaffe: [number, number][], price: [number, number][]) => ({
  text: "Kaffe 49,90",
  words: [
    [
      { t: "Kaffe", s: 1, q: kaffe },
      { t: "49,90", s: 1, q: price },
    ],
  ],
  turns: [turn],
});

describe("readOf", () => {
  // Read upright, Kaffe is at x 0.1 to 0.3 and the price at 0.7 to 0.9, both at y 0.4 to 0.5.
  const cases: [number, [number, number][], [number, number][]][] = [
    [
      90,
      [
        [0.4, 0.9],
        [0.4, 0.7],
        [0.5, 0.7],
        [0.5, 0.9],
      ],
      [
        [0.4, 0.3],
        [0.4, 0.1],
        [0.5, 0.1],
        [0.5, 0.3],
      ],
    ],
    [
      270,
      [
        [0.6, 0.1],
        [0.6, 0.3],
        [0.5, 0.3],
        [0.5, 0.1],
      ],
      [
        [0.6, 0.7],
        [0.6, 0.9],
        [0.5, 0.9],
        [0.5, 0.7],
      ],
    ],
  ];
  it.each(cases)("reads a page turned %i upright and marks it as sent", (turn, kaffe, price) => {
    const { words } = readOf(answer(turn, kaffe, price));
    expect(words[0]!.x0).toBeCloseTo(0.1);
    expect(words[0]!.x1).toBeCloseTo(0.3);
    expect(words[0]!.y0).toBeCloseTo(0.4);
    expect(words[1]!.x0).toBeCloseTo(0.7);
    const mark = markOfWords([0, 1], words)!;
    expect([mark.y0, mark.y1]).toEqual([0.1, 0.9]);
    expect(mark.x1 - mark.x0).toBeCloseTo(0.1);
    expect(mark.rows[0]!.top[0]).toEqual(kaffe[0]);
  });
});
