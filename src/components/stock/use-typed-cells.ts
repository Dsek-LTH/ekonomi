"use client";

// The counts typed into a stock sheet (a night's, a delivery's): text until saved, since a cell can hold its own
// working (`24*10+30`). A cell shows the working while it has the caret and the answer otherwise.
import { useState } from "react";
import { isExpression, isQuantityInput, quantity } from "@/lib/stock/quantity";

type Typed = Record<string, string>;

export function useTypedCells({
  typed,
  setTyped,
  booked = () => 0,
}: {
  /** What is typed, by cell. A cell nobody has touched is absent. */
  typed: Typed;
  setTyped: (next: (prev: Typed) => Typed) => void;
  /** What a cell stands at before anything is typed. */
  booked?: (key: string) => number;
}) {
  /** Which cell has the caret. */
  const [focusKey, setFocusKey] = useState<string | null>(null);

  /** What a cell is booked at, as text. Nothing at all when it is nothing. */
  const bookedText = (key: string): string => {
    const n = booked(key);
    return n === 0 ? "" : String(n);
  };

  /** What would be written. Text that does not add up yet leaves the cell where it was. */
  const number = (key: string): number => {
    const text = typed[key];
    if (text === undefined) return booked(key);
    if (text.trim() === "") return 0;
    const q = quantity(text);
    return q.ok ? q.value : booked(key);
  };

  const display = (key: string): string => {
    const raw = typed[key];
    if (raw === undefined) return bookedText(key);
    if (focusKey === key) return raw;
    if (raw.trim() === "") return "";
    const q = quantity(raw);
    return q.ok ? String(q.value) : raw;
  };

  /** The working behind an answer, for the tooltip of a cell without the caret. */
  const working = (key: string): string | undefined => {
    const raw = typed[key];
    return raw !== undefined && focusKey !== key && isExpression(raw) ? raw : undefined;
  };

  /** Back to what is booked (Escape). */
  const reset = (key: string) => setTyped((prev) => ({ ...prev, [key]: bookedText(key) }));

  const cellProps = (key: string) => ({
    inputMode: "numeric" as const,
    value: display(key),
    // Arriving seeds the cell with what it says, so correcting 120 to 100 is an edit.
    onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
      setFocusKey(key);
      setTyped((prev) => (prev[key] === undefined ? { ...prev, [key]: bookedText(key) } : prev));
      const el = e.currentTarget;
      requestAnimationFrame(() => el.select());
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const text = e.target.value;
      if (isQuantityInput(text)) setTyped((prev) => ({ ...prev, [key]: text }));
    },
    onBlur: () => setFocusKey((k) => (k === key ? null : k)),
  });

  return { focusKey, number, working, reset, cellProps };
}
