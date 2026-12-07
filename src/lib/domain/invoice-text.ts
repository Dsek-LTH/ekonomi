// Reading a supplier invoice's text for the fields the treasurer would otherwise type. Pure. Text
// comes from the PDF text layer (lib/server/pdf-text.ts), or for a scan or a photo from our own OCR
// (lib/server/invoice-prefill.ts). Every field is a suggestion, found by label ("Förfallodatum": same
// line or the next), and which lines it was read from is kept, to mark it on the document.

import { isValidOcr } from "./supplier-invoice";
import { isoDay } from "@/lib/domain/date";

export interface InvoiceTextFields {
  amount?: number; // öre
  dueDate?: string; // YYYY-MM-DD
  invoiceDate?: string;
  invoiceNumber?: string;
  ocr?: string;
  bankgiro?: string;
  plusgiro?: string;
  supplierOrgNo?: string;
  /** "Er referens": often a name, or a cost centre code. Read for routing as well as shown. */
  reference?: string;
}

export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let y: string, m: string, d: string;
  let match = s.match(/\b(20\d{2})[-./ ]?(\d{2})[-./ ]?(\d{2})\b/);
  if (match) [, y, m, d] = match;
  else if ((match = s.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/))) {
    [, d, m, y] = match;
  } else if ((match = s.match(/\b(\d{2})(\d{2})(\d{2})\b/))) {
    // YYMMDD, as a bankgiro slip prints it.
    [, y, m, d] = match;
    y = `20${y}`;
  } else return null;
  const mm = m.padStart(2, "0");
  const dd = d.padStart(2, "0");
  const iso = `${y}-${mm}-${dd}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && isoDay(date) === iso ? iso : null;
}

/** An amount as printed ("1 250,00", "1.250,00", "1250.00", "1 250 kr") into öre. The last amount-shaped thing on the line, since a total line often starts with another number ("Summa 3 st"). */
export function parseAmount(raw: string): number | null {
  const found = raw.match(/\d{1,3}(?:[  .]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{2})?/g);
  if (!found) return null;
  const last = found[found.length - 1];
  const decimal = last.match(/[.,](\d{2})$/);
  const whole = (decimal ? last.slice(0, -3) : last).replace(/[  .,]/g, "");
  if (!whole) return null;
  const ore = Number(whole) * 100 + (decimal ? Number(decimal[1]) : 0);
  return Number.isFinite(ore) && ore > 0 ? ore : null;
}

/**
 * A candidate value and the lines it stands on: the label's, and the next when the value is there. `from` is where
 * the label starts on its line: the label and its value are from there on, not what is printed before it in another
 * column.
 */
interface Candidate {
  text: string;
  at: number[];
  from?: number;
}

/** The value after a label: the rest of its line, or the next line when the label stands alone. */
function after(lines: readonly string[], label: RegExp): Candidate[] {
  const out: Candidate[] = [];
  lines.forEach((line, i) => {
    const m = line.match(label);
    if (!m) return;
    const rest = line.slice((m.index ?? 0) + m[0].length).replace(/^[\s:.]+/, "");
    if (rest) out.push({ text: rest, at: [i], from: m.index });
    if (lines[i + 1]) out.push({ text: lines[i + 1]!, at: [i, i + 1], from: m.index });
  });
  return out;
}

const first = <T>(
  xs: readonly Candidate[],
  parse: (s: string) => T | null,
): { value: T; at: number[]; from?: number } | undefined => {
  for (const x of xs) {
    const v = parse(x.text);
    if (v != null) return { value: v, at: x.at, from: x.from };
  }
  return undefined;
};

// Ordered by how sure a label is to be the sum to pay: "Att betala" always is, a plain "Summa" may be a subtotal.
const AMOUNT_LABELS = [
  /(?:summa|belopp|totalt)?\s*att betala/i,
  /totalbelopp|totalsumma|total amount|amount due|total due/i,
  /\b(?:totalt|total|summa)\b/i,
];

const BG = /\b(\d{3,4}-\d{4})\b/;
const PG = /\b(\d{1,7}-\d)\b/;
const ORG = /\b(\d{6}-\d{4})\b/;

/** The fields, and for each the lines of the text it was read from (by index), to mark it on the document. */
export interface InvoiceTextReading {
  fields: InvoiceTextFields;
  at: Partial<Record<keyof InvoiceTextFields, number[]>>;
  /** Where on the first of its lines (the label's) a field starts, in characters, where that is known. */
  from: Partial<Record<keyof InvoiceTextFields, number>>;
}

export function parseInvoiceText(
  lines: readonly string[],
  opts: { ownOrgNo?: string | null } = {},
): InvoiceTextFields {
  return readInvoiceText(lines, opts).fields;
}

export function readInvoiceText(
  lines: readonly string[],
  opts: { ownOrgNo?: string | null } = {},
): InvoiceTextReading {
  const fields: InvoiceTextFields = {};
  const at: InvoiceTextReading["at"] = {};
  const from: InvoiceTextReading["from"] = {};
  const put = <K extends keyof InvoiceTextFields>(
    key: K,
    found: { value: NonNullable<InvoiceTextFields[K]>; at: number[]; from?: number } | undefined,
  ) => {
    if (!found) return;
    fields[key] = found.value;
    at[key] = found.at;
    if (found.from !== undefined) from[key] = found.from;
  };

  for (const label of AMOUNT_LABELS) {
    const v = first(after(lines, label), parseAmount);
    if (v) {
      put("amount", v);
      break;
    }
  }

  // "Forfallodatum" too: a text layer with a font lacking the Swedish letters drops them.
  put(
    "dueDate",
    first(
      after(lines, /f[öo]rfallo(?:datum|dag)|f[öo]rfaller|betala senast|sista betal\w*|due date/i),
      parseDate,
    ),
  );
  put("invoiceDate", first(after(lines, /fakturadatum|invoice date/i), parseDate));

  put(
    "invoiceNumber",
    first(after(lines, /faktura(?:nummer|nr\.?)|faktura nr\.?|invoice (?:no\.?|number)/i), (s) => {
      const m = s.match(/^\s*([A-Za-z0-9][A-Za-z0-9-/]{1,30})/);
      return m ? m[1]! : null;
    }),
  );

  put(
    "ocr",
    first(after(lines, /\bocr(?:-?nummer|-?nr)?\b|referensnummer/i), (s) => {
      // A number whose check digit does not add up is misread or something else: leave it for the treasurer.
      const m = s.replace(/\s/g, "").match(/^(\d{2,25})/);
      return m && isValidOcr(m[1]!) ? m[1]! : null;
    }),
  );

  put(
    "bankgiro",
    first(after(lines, /\b(?:bankgiro|bg)\b(?:\s*nr\.?)?/i), (s) => s.match(BG)?.[1] ?? null),
  );
  put(
    "plusgiro",
    first(
      after(lines, /\b(?:plusgiro|postgiro|pg)\b(?:\s*nr\.?)?/i),
      (s) => s.match(PG)?.[1] ?? null,
    ),
  );

  // The supplier's, not ours: the section's own org number is printed too, as the customer's.
  const own = opts.ownOrgNo ?? null;
  put(
    "supplierOrgNo",
    first(
      [
        ...after(lines, /org(?:anisations)?\.?\s*-?\s*n(?:umme)?r\.?|org\.? ?nr/i),
        ...lines.map((text, i) => ({ text, at: [i] })),
      ],
      (s) => {
        const all = [...s.matchAll(new RegExp(ORG, "g"))].map((m) => m[1]!);
        return all.find((o) => o !== own) ?? null;
      },
    ),
  );

  put(
    "reference",
    first(after(lines, /\ber(?:t)? ref(?:erens)?\.?|your reference/i), (s) => {
      const v = s.trim().slice(0, 60);
      return v || null;
    }),
  );

  return { fields, at, from };
}
