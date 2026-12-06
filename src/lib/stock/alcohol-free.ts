// What the section does not stock: drinks of at most 2.25 % (the law's limit for an alkoholdryck, so lättöl too).
// Never a product in the alcohol stock, but bought on the same receipts, so the delivery sheet puts such lines on
// the utlägg and not on the stock.
import { abvOf } from "@/lib/stock/receipt";

/** At or under this, per cent by volume, a drink is not an alkoholdryck and is not stocked. */
export const ALCOHOL_FREE_MAX_ABV = 2.25;

export function isAlcoholFreeAbv(abv: number | null | undefined): boolean {
  return abv != null && Number.isFinite(abv) && abv <= ALCOHOL_FREE_MAX_ABV;
}

/**
 * Said in a receipt line's name: "Alkoholfri", "Alkfri", "Non Alc" (as OCR reads it too: "Non-A1c", "Non Atcoholtc", "Nn Alc", "non a
 * alc"), "Alcohol free", "0,0%", or a strength at or under the limit.
 */
const ALCOHOL_FREE_NAME =
  /\b(?:alkoholfri|alkfri|alcohol[\s-]?free)|\bn[o0]?n[\s-]*(?:a\s+)?a[l1t][ck]|\b0[,.]0\s?%/i;

export function looksAlcoholFree(name: string): boolean {
  return ALCOHOL_FREE_NAME.test(name) || isAlcoholFreeAbv(abvOf(name));
}
