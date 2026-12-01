// Free-text search folds case and accents on both sides, so "vina" finds "Viña" and
// "sexmastare" finds "Sexmästare". The other way round works too: "café" finds "Cafe".

// Letters that are their own letter in Unicode rather than a base letter plus a mark,
// so NFD leaves them whole.
const SPECIAL: Record<string, string> = {
  ø: "o",
  æ: "ae",
  œ: "oe",
  ß: "ss",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
};

/** Lowercased with diacritics removed. Only for comparing, never for display or storage. */
export function foldForSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[øæœßłđðþ]/g, (c) => SPECIAL[c] ?? c);
}

/** Whether `text` contains `query`, ignoring case and accents. An empty query matches. */
export function searchMatches(text: string | null | undefined, query: string): boolean {
  return foldForSearch(text ?? "").includes(foldForSearch(query.trim()));
}
