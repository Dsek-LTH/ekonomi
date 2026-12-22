// What a value can look like, read off a few words of a line. Each reader takes the words' text joined as printed
// and gives the value, or null. Pure.

const MONTHS: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  mars: 3,
  march: 3,
  apr: 4,
  april: 4,
  maj: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  aug: 8,
  augusti: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oct: 10,
  oktober: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function iso(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A date, the whole text: 2025-09-24, 2025/09/24, 20250924, 24.09.2025, 24/9/2025, 250924, 25-09-24, 24 sep 2025. */
export function readDate(raw: string): string | null {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[.,:;]$/, "");
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(20\d{2})[-./ ]?(\d{1,2})[-./ ]?(\d{1,2})$/)))
    return iso(+m[1]!, +m[2]!, +m[3]!);
  // Day first, as in Europe. A second number over 12 can only be a day: an American date ("10/22/2023").
  if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})$/)))
    return +m[2]! > 12 && +m[1]! <= 12 ? iso(+m[3]!, +m[1]!, +m[2]!) : iso(+m[3]!, +m[2]!, +m[1]!);
  if ((m = s.match(/^(\d{2})-(\d{2})-(\d{2})$/))) return iso(2000 + +m[1]!, +m[2]!, +m[3]!);
  if ((m = s.match(/^(\d{2})(\d{2})(\d{2})$/))) return iso(2000 + +m[1]!, +m[2]!, +m[3]!);
  if ((m = s.match(/^(\d{1,2})[.-]? ?([a-zåäö]{3,9})\.?[ -](20\d{2})$/)) && MONTHS[m[2]!])
    return iso(+m[3]!, MONTHS[m[2]!]!, +m[1]!);
  if ((m = s.match(/^([a-z]{3,9})\.? (\d{1,2}),? (20\d{2})$/)) && MONTHS[m[1]!])
    return iso(+m[3]!, MONTHS[m[1]!]!, +m[2]!);
  return null;
}

/**
 * An amount in öre, the whole text: "1 250,00", "1.250,00", "1250.00", "1,250.00", "60 000", "SEK 5 606,05",
 * "5 606,05 kr", "-1 234,00". Thousands grouped by a space, a point or a comma; the decimals by a comma or a point.
 * `whole`: whether it had no decimals (a weaker sign of a sum).
 */
export function readAmount(raw: string): { ore: number; whole: boolean } | null {
  let s = raw
    .trim()
    .replace(/^(sek|kr|:-)\s*/i, "")
    .replace(/\s*(sek|kr|:-|kronor)$/i, "")
    .replace(/[\u2212\u2013]/g, "-");
  const negative = /^-|-$/.test(s);
  s = s.replace(/^-\s*|\s*-$/g, "");
  let m: RegExpMatchArray | null;
  let whole: string;
  let dec = "";
  if ((m = s.match(/^(\d{1,3}(?:[ \u00a0.]\d{3})+|\d+),(\d{2})$/))) {
    [, whole, dec] = m as unknown as [string, string, string];
  } else if ((m = s.match(/^(\d{1,3}(?:[ \u00a0,]\d{3})+|\d+)\.(\d{2})$/))) {
    [, whole, dec] = m as unknown as [string, string, string];
  } else if ((m = s.match(/^(\d{1,3}(?:[ \u00a0]\d{3})+|\d{1,7})(?:[,.]-{1,2}|:-)?$/))) {
    whole = m[1]!;
  } else return null;
  const kr = Number(whole.replace(/[ \u00a0.,]/g, ""));
  if (!Number.isFinite(kr) || kr > 99_999_999) return null;
  const ore = kr * 100 + (dec ? Number(dec) : 0);
  return { ore: negative ? -ore : ore, whole: !dec };
}

/** Luhn's mod 10, which OCR numbers, bankgiro and org numbers end in. */
export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return digits.length > 1 && sum % 10 === 0;
}

/** Digits only, from digits printed in groups ("4061 8558 07"). */
export function readDigits(raw: string): string | null {
  const s = raw.trim().replace(/[.:;]$/, "");
  if (!/^[\d ]+$/.test(s) || !/\d/.test(s)) return null;
  const d = s.replace(/ /g, "");
  return d.length >= 2 && d.length <= 25 ? d : null;
}

/** A bankgiro, "123-4567" or "1234-5678" (or the eight digits run together next to its label). */
export function readBankgiro(raw: string): string | null {
  // "SE603-2635": a country code some print before it.
  const s = raw
    .trim()
    .replace(/[.,:;]$/, "")
    .replace(/^SE(?=\d)/i, "");
  let m = s.match(/^(\d{3,4})[- ](\d{4})$/);
  if (m) return `${m[1]}-${m[2]}`;
  m = s.match(/^(\d{7,8})$/);
  if (m) return `${m[1]!.slice(0, -4)}-${m[1]!.slice(-4)}`;
  return null;
}

/** A plusgiro, "12345-6" or "12 34 56-7". */
export function readPlusgiro(raw: string): string | null {
  const s = raw
    .trim()
    .replace(/[.,:;]$/, "")
    .replace(/ /g, "");
  const m = s.match(/^(\d{1,7})-(\d)$/);
  return m ? `${m[1]}-${m[2]}` : null;
}

/** An org number, "556677-8899", "5566778899", or off a VAT number "SE556677889901". */
export function readOrgNo(raw: string): string | null {
  const s = raw
    .trim()
    .replace(/[.,:;]$/, "")
    .replace(/ /g, "");
  let m = s.match(/^(\d{6})-?(\d{4})$/);
  if (!m) m = s.match(/^SE(\d{6})(\d{4})(?:01)?$/i);
  if (!m) return null;
  return `${m[1]}-${m[2]}`;
}

/** An invoice number: letters, digits and a few joiners, with at least one digit. */
export function readInvoiceNumber(raw: string): string | null {
  const s = raw.trim().replace(/[.,:;]$/, "");
  // Digits in groups, as a card or Klarna prints it: "1005 8878 3900 9266".
  if (/^\d{1,4}( \d{4}){2,5}$/.test(s)) return s;
  if (!/^[A-Za-z0-9][A-Za-z0-9\-/._]{0,29}$/.test(s) || !/\d/.test(s)) return null;
  return s;
}
