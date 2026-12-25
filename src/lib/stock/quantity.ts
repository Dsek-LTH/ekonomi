// A typed count that may be a sum (`24*10+30`), added up by lib/domain/arithmetic.

import { evaluate } from "@/lib/domain/arithmetic";

/** What a typed count came to, or why it did not. */
interface Quantity {
  /** A whole number, never negative. */
  value: number;
  /** Whether the text is a valid sum. Empty text is not. */
  ok: boolean;
}

/** Characters a sum may contain, refused as typed. */
const ALLOWED = /^[0-9+\-*/().,\s]*$/;

export const isQuantityInput = (text: string): boolean => ALLOWED.test(text);

/** Whether this is a sum rather than a plain figure. Display only (the cell is tinted). */
export const isExpression = (text: string): boolean => /[+\-*/()]/.test(text.trim());

/** Rounded to a whole thing, and nothing below zero. */
export function quantity(text: string): Quantity {
  const raw = evaluate(text);
  if (raw === null) return { value: 0, ok: false };
  return { value: Math.max(0, Math.round(raw)), ok: true };
}

/** A counted box as it may be booked: a whole number from zero up, or null when it is empty, half typed or negative. */
export function countOf(text: string | undefined): number | null {
  const raw = evaluate(text ?? "");
  return raw === null || raw < 0 ? null : Math.round(raw);
}
