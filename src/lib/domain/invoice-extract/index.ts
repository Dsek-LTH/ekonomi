// Reading a levfaktura's fields off its words: the PDF's own text, or our OCR's (lib/server/invoice-prefill.ts). Pure,
// and quick (a few milliseconds). Every field is a suggestion for a person to check.
//
// For each field, every value it could be is listed (a date, an amount, a run of digits, the words after a label),
// and each is described by where it stands: to the right of or under one of the field's labels (lexicon.ts), how far,
// how sure that label is, whether it is that label's nearest value, where on the page, whether its check digit adds
// up. A small model learnt from labelled invoices (model.json, scripts/invoice-train.ts) weighs that into a score,
// and the best value is taken if it is sure enough. A field left empty is better than one filled wrong. Then the
// fields are checked against each other (a due date is not before the invoice date). Each value keeps the words it
// was read from, to mark it on the document.
import { charWidth, fold, linesOf, median, type DocWord, type Line } from "./text";
import { FIELD_KEYS, LEXICON, type FieldKey } from "./lexicon";
import {
  luhn,
  readAmount,
  readBankgiro,
  readDate,
  readDigits,
  readInvoiceNumber,
  readOrgNo,
  readPlusgiro,
} from "./values";
import { receiptRows } from "../receipt-rows";
import modelJson from "./model.json";
import receiptModelJson from "./receipt-model.json";

export { FIELD_KEYS, type FieldKey };

export type FieldValue = string | number;

/** The fields as read, each a suggestion. Amounts in öre, dates YYYY-MM-DD. */
export interface InvoiceTextFields {
  amount?: number;
  /** Öresutjämning as printed, signed, under a krona. */
  rounding?: number;
  dueDate?: string;
  invoiceDate?: string;
  invoiceNumber?: string;
  ocr?: string;
  bankgiro?: string;
  plusgiro?: string;
  supplierOrgNo?: string;
  /** The printed "Er referens" (and its kin): the buyer's, ours. A name, or a cost centre code we asked for. */
  ourReference?: string;
  /** The printed "Vår referens": the supplier's contact. */
  yourReference?: string;
  /** The supplier's name as printed. */
  supplierName?: string;
}

export interface Found {
  value: FieldValue;
  /** The words the value was read from (indices into the document's words). */
  words: number[];
  /** The label's words it was read by, where it had one. */
  label: number[];
  /** How sure the model is, 0 to 1. */
  score: number;
}

export interface Extraction {
  fields: InvoiceTextFields;
  found: Partial<Record<FieldKey, Found>>;
}

export interface ExtractOptions {
  /** The buyer's own org number, printed on the invoice too: never the supplier's. */
  ownOrgNo?: string | null;
  /** Names the buyer goes by, folded: never the supplier's name or a reference. */
  ownNames?: readonly string[];
  /** Today, YYYY-MM-DD: a purchase is not dated after it, nor long before (the receipt model's features). */
  today?: string;
}

/** How long before today a receipt can be dated and still be claimed: the fiscal year and a little. */
const RECEIPT_DAYS = 400;

interface LabelHit {
  field: FieldKey;
  tier: 1 | 2 | 3;
  words: number[];
  line: number;
  page: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface Candidate {
  field: FieldKey;
  value: FieldValue;
  words: number[];
  line: number;
  label: LabelHit | null;
  features: number[];
}

export const FEATURES = [
  "bias",
  "right",
  "below",
  "rightGap",
  "belowLines",
  "tier1",
  "tier2",
  "tier3",
  "noLabel",
  "nearestIsOwn",
  "checksum",
  "laterPage",
  "top",
  "bottom",
  "repeats",
  "height",
  "ocrScore",
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "spanWords",
  "labelFirstOnLine",
] as const;

/** A way to pay printed on a receipt's line, before what it was charged. */
const PAID_BY =
  /^(kort|bankkort|kortbetalning|visa|mastercard|maestro|amex|debit|kredit|swish|kontant|kontanter|betalt|betalat|kreditkort|card)\b/;

/** A word naming a receipt's date as when it was bought or paid. */
const PURCHASE_DATE =
  /^(kopdatum|kvittodatum|kvitto|transaktionsdatum|betalningsdatum|betaldatum|kopet|kop|datum:?|dat:?|date:?|purchased|purchase|transaktion|betalning|betald)\b/;

/** A word naming a date of something else than the purchase. */
const OTHER_DATE =
  /^(bokforingsdatum|bokford|valutadatum|valuta|forfallodatum|forfaller|forfallodag|giltig|aterkop|aterkopsratt|sista|bast|due|expires|valid|period|leveransdatum)\b/;

/** A word on a line about the moms, or a figure without it. */
const VAT_WORD =
  /^(moms|vat|exkl|exklusive|excl|excluding|excl\.|netto|net|varav|ex|underlag|momsbelopp|momspliktigt|before|subtotal|delsumma)\b/;

/** A word on a line saying its figure is with the moms: the total's. */
const WITH_VAT = /^(inkl|inklusive|incl|including|grand)\b/;

/** Per field, a weight per feature (FEATURES) and the score of "not printed". */
export type Model = Record<FieldKey, { weights: number[]; none: number }>;
const MODEL = modelJson as unknown as Partial<Model>;
const RECEIPT_MODEL = receiptModelJson as unknown as Partial<Model>;

const SUFFIX =
  /\b(ab|aktiebolag|hb|kb|handelsbolag|ekonomisk forening|ek\. ?for\.?|inc|ltd|llc|gmbh|a\/s|aps|oy|as|bv|ug)\b/;

/** Words that make a name an organisation's, as "AB" does a company's. */
const ORG_WORD =
  /(universitet(et)?|nation(en)?|kar(en)?|sektion(en)?|forening(en)?|kommun(en)?|myndighet(en)?|region(en)?|stiftelse(n)?|klubb(en)?|bolag(et)?|forbund(et)?|kyrka(n)?|akademi(en)?|hogskola(n)?|institut(et)?|verk(et)?|styrelse(n)?|allians(en)?|kompani(et)?)\b/;

/** A bank, a payment service or a factoring company: it collects for the seller and is printed beside it. */
const INTERMEDIARY =
  /\b(svea (ekonomi|bank|finans)|fortnox finans|billie|paypal|klarna|nordea|se-banken|seb|skandinaviska enskilda|handelsbanken|swedbank|sparbank\w*|danske bank|lansforsakringar|collector|resurs bank|qliro|walley|payex|visma (finance|collectors)|marginalen|intrum|lowell|wasa kredit|ikano|santander|dnb|bankgirot|plusgirot|privatgiro|sparbanksgiro|stripe|zettle|adyen|bambora|nets)\b/;

/** Lines of a bankgiro slip and other print that is never a name. */
const BOILERPLATE =
  /(kan inte|far inte|lamnas|anteckningar|godkand for f-skatt|innehar f-skatt|f-skattsedel|anmal via|meddelanden|vanligen|var god|tack for|riv har|avlases|maskinellt|dagar netto|^\d+ dagar|var ?god|gor ?inga|andringar|related to|inquiries|held by|^bic\b)/;

/** Words of labels and headings, beside the lexicon's: a stretch made only of them is no name. */
const LABEL_VOCABULARY = new Set([
  ...LEXICON.flatMap((e) => e.words.flatMap((w) => w.split("/"))).map((w) =>
    w.replace(/[.:*]+$/, ""),
  ),
  ..."telefon tel fax mobil e-mail email epost e-post hemsida web webb www adress postadress besoksadress sate foretagets styrelsens varav exkl inkl exklusive inklusive net gross amount moms momsfritt referensnr kundnr kundnummer sida dagar netto villkor leverans leveransvillkor betalningsvillkor och for vid bank iban bic kod bic.kod swift internet drojsmalsranta forfallodagen efter forsakringsnummer skattekostnad inbetalning girering avi tele verkstallande direktor direktorer monternr enligt foljesedel ean ean-kod var debiteras arlig g internt kontakt reg.nr regnr betala till lev.mangd mangd vat.no vat no org.nr vat-nr ert er iban-nr avgift balanskonto summa delivery address lev ant enhet".split(
    " ",
  ),
]);

/** Words of a table's header row: a segment made of them only is no name. */
const HEADER_WORD =
  /^(artikelnr|artnr|art|text|antal|st|styckpris|a-pris|apris|pris|rabatt|belopp|summa|enhet|moms|netto|kronor|ore|kr|sek|benamning|beskrivning|datum|period|%|nr)$/;

/** An address, never a name: a street, a box, a postcode. */
const ADDRESS =
  /\b(vag|vagen|gata|gatan|alle|plan|torg|torget|stigen|backe|box|postbox|c\/o)\b|\b\d{3} ?\d{2}\b|\d+[a-z]?$/;

/** Words alone on a line that are never a company's name. */
const GENERIC =
  /^(moms|sverige|sweden|summa|totalt|total|faktura|invoice|kvitto|datum|kund|kunduppgifter|leveransadress|fakturaadress|adress|address|telefon|e-post|email|bank|betalning|betalningsvillkor|specifikation|beskrivning|antal|pris|belopp|referens|org|sek|kreditfaktura|inbetalningskort|betalningsmottagare|mottagare|avsandare)$/;

const strip = (s: string) => fold(s).replace(/[:.]+$/, "");

/** The labels on the document: each run of words that is one of the lexicon's, the longest where they overlap. */
export function labelsOf(words: readonly DocWord[], lines: readonly Line[]): LabelHit[] {
  const hits: LabelHit[] = [];
  lines.forEach((line, li) => {
    const folded = line.words.map((i) => strip(words[i]!.text));
    // The punctuation a word ends in, or that stands alone after it ("Att :").
    const ends = line.words.map((i, k) => {
      const own = /[:.]$/.exec(words[i]!.text)?.[0];
      const next = /^[:.]/.exec(words[line.words[k + 1] ?? -1]?.text ?? "")?.[0];
      return own ?? next ?? "";
    });
    const taken = new Map<number, string>();
    const found: { at: number; len: number; entry: (typeof LEXICON)[number] }[] = [];
    for (let at = 0; at < folded.length; at++) {
      for (const entry of LEXICON) {
        const n = entry.words.length;
        if (at + n > folded.length) continue;
        let ok = true;
        for (let k = 0; k < n && ok; k++) {
          const want = entry.words[k]!.replace(/[:.]+$/, "");
          ok = want.endsWith("*")
            ? folded[at + k]!.startsWith(want.slice(0, -1))
            : folded[at + k] === want;
        }
        // "att:" is a label only with its colon: "att" alone is in every sentence.
        const mark = /[:.]$/.exec(entry.words[n - 1]!)?.[0];
        if (ok && mark && ends[at + n - 1] !== mark) ok = false;
        if (ok) found.push({ at, len: n, entry });
      }
    }
    // Longest first: "summa att betala" over "att betala", "fakturanummer" over "faktura".
    found.sort((a, b) => b.len - a.len || a.entry.tier - b.entry.tier);
    for (const f of found) {
      const span = Array.from({ length: f.len }, (_, k) => f.at + k);
      // A word is in one label, the longest. The same run may label two fields ("Bankgiro/Postgiro"), but a part
      // of one is no label of its own ("referens" in "Vår referens").
      const id = `${f.at}:${f.len}`;
      if (span.some((k) => taken.has(k) && taken.get(k) !== id)) continue;
      if (
        hits.some((h) => h.field === f.entry.field && h.line === li && taken.get(span[0]!) === id)
      )
        continue;
      span.forEach((k) => taken.set(k, id));
      // "Totalsumma netto", "Summa exkl. moms": a subtotal, not what is to be paid.
      const next = folded[f.at + f.len];
      if (f.entry.field === "amount" && next && /^(netto|exkl|exklusive|ex|utan)$/.test(next))
        continue;
      const ws = span.map((k) => line.words[k]!);
      hits.push({
        field: f.entry.field,
        tier: f.entry.tier,
        words: ws,
        line: li,
        page: line.page,
        x0: Math.min(...ws.map((i) => words[i]!.x0)),
        x1: Math.max(...ws.map((i) => words[i]!.x1)),
        y0: Math.min(...ws.map((i) => words[i]!.y0)),
        y1: Math.max(...ws.map((i) => words[i]!.y1)),
      });
    }
  });
  return hits;
}

type Reader = (text: string) => FieldValue | null;

const READERS: Partial<Record<FieldKey, { read: Reader; maxWords: number }>> = {
  invoiceDate: { read: readDate, maxWords: 5 },
  dueDate: { read: readDate, maxWords: 5 },
  amount: { read: (s) => readAmount(s)?.ore ?? null, maxWords: 4 },
  rounding: {
    read: (s) => {
      const a = readAmount(s);
      return a && !a.whole && Math.abs(a.ore) < 100 ? a.ore : null;
    },
    maxWords: 3,
  },
  ocr: { read: readDigits, maxWords: 6 },
  invoiceNumber: { read: readInvoiceNumber, maxWords: 6 },
  bankgiro: { read: readBankgiro, maxWords: 2 },
  plusgiro: { read: readPlusgiro, maxWords: 5 },
  supplierOrgNo: { read: readOrgNo, maxWords: 2 },
};

/** Fields read as the words after their label, not by a shape of their own. */
const TEXT_FIELDS: FieldKey[] = ["ourReference", "yourReference"];

export function extractInvoice(words: readonly DocWord[], opts: ExtractOptions = {}): Extraction {
  return decide(candidatesOf(words, opts));
}

/** The fields a shop's receipt is read for: the date it was paid and what was paid. */
export const RECEIPT_FIELDS = ["invoiceDate", "amount"] as const satisfies readonly FieldKey[];

/**
 * A receipt's date and total, by the receipt model (receipt-model.json, scripts/receipt-train.ts): the same
 * candidates as an invoice's, weighed as receipts print them (a date beside a time and unlabelled, a total on the card
 * slip). `today` keeps a date in the future or older than a claim can be from being taken.
 */
export function extractReceipt(words: readonly DocWord[], today: string): Extraction {
  return decide(
    candidatesOf(words, { today }).filter((c) =>
      (RECEIPT_FIELDS as readonly FieldKey[]).includes(c.field),
    ),
    RECEIPT_MODEL,
  );
}

/** Every value each field could be, with its features (also for learning the model, scripts/invoice-train.ts). */
export function candidatesOf(read: readonly DocWord[], opts: ExtractOptions = {}): Candidate[] {
  // Dashes as one: a PDF may set a number's dash as a hyphen (U+2010), an en dash or a soft hyphen beside one.
  const words = read.map((w) =>
    /[\u00ad\u2010-\u2013\u2212]/.test(w.text)
      ? {
          ...w,
          text: w.text
            .replace(/\u00ad/g, "")
            .replace(/[\u2010-\u2013\u2212]+/g, "-")
            .replace(/-{2,}/g, "-"),
        }
      : w,
  );
  const lines = linesOf(words);
  // The document's first page (a cover left out before it starts at 1). "A later page" is one after it.
  const firstPage = words.length ? Math.min(...words.map((w) => w.page)) : 0;
  const lineOf = new Map<number, number>();
  lines.forEach((l, li) => l.words.forEach((w) => lineOf.set(w, li)));
  const labels = labelsOf(words, lines);
  const labelWord = new Set(labels.flatMap((l) => l.words));
  const heights = words.map((w) => w.y1 - w.y0);
  const medianHeight = median(heights) || 0.01;
  const cw = median(words.map(charWidth)) || 0.006;
  const own = opts.ownOrgNo ?? null;
  const ownNames = opts.ownNames ?? [];

  const box = (ws: readonly number[]) => ({
    x0: Math.min(...ws.map((i) => words[i]!.x0)),
    x1: Math.max(...ws.map((i) => words[i]!.x1)),
    y0: Math.min(...ws.map((i) => words[i]!.y0)),
    y1: Math.max(...ws.map((i) => words[i]!.y1)),
  });

  /** How a value stands to a label: to its right on its line, or under it within three lines. */
  function relation(ws: readonly number[], li: number, l: LabelHit) {
    const b = box(ws);
    const line = lines[li]!;
    if (l.page !== line.page) return null;
    if (l.line === li && b.x0 >= l.x1 - cw * 0.5) {
      // Nothing that is another label between them.
      const between = line.words.some((i) => {
        const w = words[i]!;
        return w.x0 > l.x1 && w.x1 < b.x0 && labelWord.has(i) && !l.words.includes(i);
      });
      if (between) return null;
      return { kind: "right" as const, gap: (b.x0 - l.x1) / cw, lines: 0 };
    }
    const dl = li - l.line;
    if (dl >= 1 && dl <= 3) {
      // Under it, or set a little right of it as a right-aligned total is under its label.
      const overlap = Math.min(b.x1, l.x1 + 8 * cw) - Math.max(b.x0, l.x0 - 4 * cw);
      if (overlap > 0)
        return { kind: "below" as const, gap: Math.abs(b.x0 - l.x0) / cw, lines: dl };
    }
    return null;
  }

  /** The candidate's features, from the label that suits it best. */
  function describe(field: FieldKey, value: FieldValue, ws: number[], li: number, extra: number[]) {
    let best: { l: LabelHit; r: NonNullable<ReturnType<typeof relation>>; cost: number } | null =
      null;
    let nearestAny = Infinity;
    for (const l of labels) {
      const r = relation(ws, li, l);
      if (!r) continue;
      // A label on the value's line with nothing between them is its label however wide the gap (a total set at
      // the right edge of its row): a wide gap costs no more than a line below.
      const cost = r.kind === "right" ? Math.min(r.gap, 12) : 6 + r.lines * 6 + r.gap;
      if (cost < nearestAny) nearestAny = cost;
      if (l.field !== field) continue;
      const own = cost + l.tier * 2;
      if (!best || own < best.cost + best.l.tier * 2) best = { l, r, cost };
    }
    const b = box(ws);
    const w0 = words[ws[0]!]!;
    const repeats = words.filter((w, i) => !ws.includes(i) && w.text === w0.text).length;
    const digits = String(value).replace(/\D/g, "");
    const check =
      field === "ocr" || field === "bankgiro" || field === "plusgiro" || field === "supplierOrgNo"
        ? luhn(digits)
          ? 1
          : 0
        : 0;
    const f = [
      1,
      best?.r.kind === "right" ? 1 : 0,
      best?.r.kind === "below" ? 1 : 0,
      best?.r.kind === "right" ? Math.min(best.r.gap, 40) / 40 : 0,
      best?.r.kind === "below" ? best.r.lines / 3 : 0,
      best?.l.tier === 1 ? 1 : 0,
      best?.l.tier === 2 ? 1 : 0,
      best?.l.tier === 3 ? 1 : 0,
      best ? 0 : 1,
      best && best.cost <= nearestAny + 1e-9 ? 1 : 0,
      check,
      w0.page > firstPage ? 1 : 0,
      b.y0 < 0.33 ? 1 : 0,
      b.y1 > 0.67 ? 1 : 0,
      Math.min(repeats, 3) / 3,
      Math.min((b.y1 - b.y0) / medianHeight, 3) / 3,
      Math.min(...ws.map((i) => words[i]!.score)),
      ...[...extra, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8),
      Math.min(ws.length, 6) / 6,
      best && lines[best.l.line]!.words[0] === best.l.words[0] ? 1 : 0,
    ];
    return { features: f, label: best?.l ?? null };
  }

  const candidates: Candidate[] = [];
  const push = (field: FieldKey, value: FieldValue, ws: number[], li: number, extra: number[]) => {
    const d = describe(field, value, ws, li, extra);
    candidates.push({ field, value, words: ws, line: li, label: d.label, features: d.features });
  };

  // Values with a shape of their own, from runs of up to a few words on a line, close together.
  const shaped: { field: FieldKey; value: FieldValue; ws: number[]; li: number }[] = [];
  lines.forEach((line, li) => {
    const ws = line.words;
    for (let a = 0; a < ws.length; a++) {
      if (labelWord.has(ws[a]!)) continue;
      for (let n = 1; n <= 6 && a + n <= ws.length; n++) {
        const span = ws.slice(a, a + n);
        if (n > 1) {
          const prev = words[span[n - 2]!]!;
          const next = words[span[n - 1]!]!;
          if (
            labelWord.has(span[n - 1]!) ||
            next.x0 - prev.x1 > 1.8 * Math.max(charWidth(prev), cw)
          )
            break;
        }
        const text = span.map((i) => words[i]!.text).join(" ");
        for (const [field, r] of Object.entries(READERS) as [
          FieldKey,
          { read: Reader; maxWords: number },
        ][]) {
          if (n > r.maxWords) continue;
          const v = r.read(text);
          if (v == null) continue;
          if (field === "supplierOrgNo" && own && v === own) continue;
          // A postcode and its town ("22100 LUND") is no number to pay by: the town close after it, not a label.
          const town = ws[a + n];
          if (
            (field === "invoiceNumber" || field === "ocr") &&
            /^\d{3} ?\d{2}$/.test(text) &&
            town != null &&
            !labelWord.has(town) &&
            words[town]!.x0 - words[span[span.length - 1]!]!.x1 < 2 * cw &&
            /^[A-ZÅÄÖ][A-Za-zÅÄÖåäö-]{2,}$/.test(words[town]!.text)
          )
            continue;
          // An org.nr, a personnummer, a bankgiro, a plusgiro and an OCR number all end in a Luhn check digit: one
          // without is something else (a phone number, a customer number). A supplier that prints its invoice number
          // as "OCR" without one has no OCR: the bank refuses it, and the invoice number is what to pay by.
          if (
            (field === "supplierOrgNo" ||
              field === "bankgiro" ||
              field === "plusgiro" ||
              field === "ocr") &&
            !luhn(String(v).replace(/\D/g, ""))
          )
            continue;
          shaped.push({ field, value: v, ws: span, li });
        }
      }
    }
  });

  const amounts = shaped.filter((s) => s.field === "amount").map((s) => s.value as number);
  const maxAmount = Math.max(0, ...amounts);
  // The sum of a receipt's rows, when it has two or more (one row is its own total, and says nothing). Only when asked
  // for a receipt (`today`), since an invoice's rows are no shop's rows.
  const rowList = opts.today ? receiptRows(words) : [];
  const rowSum = rowList.length >= 2 ? Math.abs(rowList.reduce((t, r) => t + r.amount, 0)) : null;
  // The largest printed with öre: an order number or a phone number read as kronor is no price.
  const maxPriced = Math.max(
    0,
    ...shaped
      .filter(
        (x) =>
          x.field === "amount" &&
          readAmount(x.ws.map((i) => words[i]!.text).join(" "))?.whole === false,
      )
      .map((x) => Math.abs(x.value as number)),
  );
  // The invoice states what is to be paid on its first page when it can. A total on a later page then belongs to a
  // specification stapled behind it (often before rounding). When the first page has none, the total is on the last.
  const headTotal = labels.some(
    (l) => l.field === "amount" && l.tier === 1 && l.page === firstPage,
  );
  const dates = shaped.filter((s) => s.field === "invoiceDate").map((s) => s.value as string);
  const latest = dates.length ? [...dates].sort().at(-1) : null;
  const earliest = dates.length ? [...dates].sort()[0] : null;
  const today = opts.today ?? null;
  const oldest = today
    ? new Date(Date.parse(today) - RECEIPT_DAYS * 86_400_000).toISOString().slice(0, 10)
    : null;
  /** Whether the value's line holds another word that matches, as a receipt prints a time beside its date. */
  const besideOnLine = (ws: readonly number[], li: number, re: RegExp) =>
    lines[li]!.words.some((i) => !ws.includes(i) && re.test(fold(words[i]!.text)));
  for (const s of shaped) {
    const text = s.ws.map((i) => words[i]!.text).join(" ");
    let extra: number[] = [];
    if (s.field === "amount") {
      const a = readAmount(text)!;
      extra = [
        s.value === maxAmount ? 1 : 0,
        a.whole ? 1 : 0,
        (s.value as number) <= 0 ? 1 : 0,
        headTotal && words[s.ws[0]!]!.page > firstPage ? 1 : 0,
        // A receipt prints what the card was charged on the card slip ("Kort 121,00", "Swish 45,00").
        besideOnLine(s.ws, s.li, PAID_BY) ? 1 : 0,
        // The moms, or what it is without it: on a receipt the total's neighbours ("Moms 25% 171,32", "Total Excl.
        // VAT 685,28"). With the moms is the total's own line ("Total Incl. VAT 856,60"): it counts the other way.
        besideOnLine(s.ws, s.li, WITH_VAT) ? -1 : besideOnLine(s.ws, s.li, VAT_WORD) ? 1 : 0,
        // How near the largest amount printed: a pant of a krona is no total of 7 074 kronor.
        maxPriced > 0 ? Math.min(1, Math.abs(s.value as number) / maxPriced) : 0,
        // What the receipt's rows add up to (lib/domain/receipt-rows.ts): the total of a shop's receipt, to the öre.
        rowSum !== null && Math.abs(s.value as number) === rowSum ? 1 : 0,
      ];
    } else if (s.field === "invoiceDate" || s.field === "dueDate") {
      extra = [
        s.value === latest ? 1 : 0,
        s.value === earliest ? 1 : 0,
        dates.filter((d) => d === s.value).length > 1 ? 1 : 0,
        // A receipt's date is printed with the time of the purchase ("2025-04-06 08:31:34", "Tid: 14:35").
        besideOnLine(s.ws, s.li, /^\d{1,2}[:.]\d{2}\b/) ? 1 : 0,
        today && (s.value as string) > today ? 1 : 0,
        oldest && (s.value as string) < oldest ? 1 : 0,
        // What kind of date a receipt says it is: when it was bought, or a date of something else (when the bank
        // booked it, a return-by date, a use-by date).
        besideOnLine(s.ws, s.li, PURCHASE_DATE) ? 1 : 0,
        besideOnLine(s.ws, s.li, OTHER_DATE) ? 1 : 0,
      ];
    } else if (s.field === "ocr") {
      extra = [String(s.value).length / 25, /[- ]/.test(text) ? 1 : 0, 0];
    } else if (s.field === "invoiceNumber") {
      extra = [
        /[a-z]/i.test(String(s.value)) ? 1 : 0,
        String(s.value).length / 30,
        /^\d+$/.test(String(s.value)) ? 1 : 0,
      ];
    } else if (s.field === "bankgiro") {
      extra = [/-/.test(text) ? 1 : 0, 0, 0];
    } else if (s.field === "supplierOrgNo") {
      extra = [/^se/i.test(text) ? 1 : 0, /-/.test(text) ? 1 : 0, 0];
    }
    push(s.field, s.value, s.ws, s.li, extra);
  }

  // The machine line along the foot of a bankgiro or plusgiro slip: "# 03040099818 # 1408 00 4 > 49591027 #14#",
  // the OCR number, kronor and öre with their check digit, and the account (#41# a bankgiro, #14# a plusgiro).
  // Printed to be read by a machine and checked by its own digits, it is the surest of all where it is.
  const SLIP =
    /#\s*(\d[\d ]{1,30}?)\s*#\s*(\d[\d ]{0,12}?)\s+(\d{2})\s+(\d)\s*>\s*(\d{5,10})\s*#\s*(\d{2})\s*#/d;
  lines.forEach((line, li) => {
    const starts: number[] = [];
    let text = "";
    for (const i of line.words) {
      if (text) text += " ";
      starts.push(text.length);
      text += words[i]!.text;
    }
    const m = SLIP.exec(text);
    if (!m) return;
    const within = (from: number, to: number) =>
      line.words.filter(
        (_, k) => starts[k]! < to && starts[k]! + words[line.words[k]!]!.text.length > from,
      );
    const at = (g: number) => {
      const [from, to] = m.indices![g]!;
      return within(from, to);
    };
    const slip = (extra: number[]) => [...extra, 0, 0, 0, 0, 0, 0, 0].slice(0, 7).concat(1);
    const ocr = m[1]!.replace(/ /g, "");
    if (luhn(ocr)) push("ocr", ocr, at(1), li, slip([ocr.length / 25, 0, 0]));
    const kronor = m[2]!.replace(/ /g, "");
    if (luhn(kronor + m[3]! + m[4]!))
      push(
        "amount",
        Number(kronor) * 100 + Number(m[3]),
        at(2),
        li,
        slip([0, m[3] === "00" ? 1 : 0, 0, 0]),
      );
    const account = m[5]!;
    if (luhn(account)) {
      if (m[6] === "14")
        push("plusgiro", `${account.slice(0, -1)}-${account.slice(-1)}`, at(5), li, slip([]));
      else
        push(
          "bankgiro",
          `${account.slice(0, -4)}-${account.slice(-4)}`,
          at(5),
          li,
          slip([0, 0, 0]),
        );
    }
  });

  // The lines of the buyer's block: our own name and the few under it, in its column.
  const ownAt: { li: number; x0: number }[] = [];
  lines.forEach((line, li) => {
    const t = fold(line.words.map((i) => words[i]!.text).join(" "));
    const k = line.words.findIndex((i) =>
      ownNames.some((n) => fold(words[i]!.text).startsWith(n.trim())),
    );
    if (k >= 0 && ownNames.some((n) => t.includes(n)))
      ownAt.push({ li, x0: words[line.words[k]!]!.x0 });
  });
  const inBuyerBlock = (ws: readonly number[], li: number) =>
    ownAt.some((o) => li >= o.li && li <= o.li + 5 && Math.abs(words[ws[0]!]!.x0 - o.x0) < 15 * cw);

  // References: the words after their label, to its right on its line or under it, up to a wide gap or a label.
  for (const l of labels) {
    if (!TEXT_FIELDS.includes(l.field)) continue;
    const line = lines[l.line]!;
    const after = line.words.filter((i) => words[i]!.x0 >= l.x1 - cw * 0.5 && !l.words.includes(i));
    const runs: { ws: number[]; li: number }[] = [];
    const run = (ws: number[], li: number) => {
      const out: number[] = [];
      for (const i of ws) {
        if (labelWord.has(i)) break;
        // Punctuation between the label and its value (": ") is neither.
        if (out.length === 0 && /^[:.\-\u2013]+$/.test(words[i]!.text)) continue;
        // The first word may stand anywhere along the line (values are often set in a column of their own), the
        // rest close after it.
        const prev = out.length ? words[out[out.length - 1]!]! : null;
        if (prev && words[i]!.x0 - prev.x1 > 6 * cw) break;
        if (out.length >= 6) break;
        out.push(i);
      }
      if (out.length) runs.push({ ws: out, li });
    };
    run(after, l.line);
    for (let dl = 1; dl <= 2; dl++) {
      const below = lines[l.line + dl];
      if (!below || below.page !== l.page) break;
      const start = below.words.filter((i) => {
        const w = words[i]!;
        return w.x1 > l.x0 - 2 * cw && w.x0 < l.x1 + 2 * cw;
      });
      // The first line with words in the label's column is its value. The lines after it are something else.
      if (start.length) {
        run(below.words.slice(below.words.indexOf(start[0]!)), l.line + dl);
        break;
      }
    }
    // Each start of a run is a candidate ("WEBBORDER 10450163" of "WEBBORDER 10450163 221 00 LUND", where the
    // next column follows close): where it ends is learnt from the gap after it and whether the run goes on.
    for (const r of runs) {
      for (let n = r.ws.length; n >= 1; n--) {
        const ws = r.ws.slice(0, n);
        const text = ws
          .map((i) => words[i]!.text)
          .join(" ")
          .replace(/^[:\-\s]+/, "")
          .replace(/^\(\d+\):?\s*/, "")
          .replace(/[,\s]+(tel\.?|telefon|(\+\d|0)[\d\s-]{6,})$/i, "")
          .replace(/\s*\/\s*org\.?(\s*nr)?:?$/i, "")
          .replace(/,$/, "")
          .trim();
        const folded = fold(text);
        if (!text || /^(saknas|x|-|n\/a)$/.test(folded)) continue;
        if (ownNames.some((n) => folded.includes(n))) continue;
        // An address or a word of a label is no reference.
        if (/\b(box|postbox|c\/o|vag|vagen|gata|gatan)\b|\b\d{3} \d{2}\b/.test(folded)) continue;
        const vocabulary = (w: string) => {
          const bare = w.replace(/[.:,]+$/, "");
          return (
            LABEL_VOCABULARY.has(bare) ||
            HEADER_WORD.test(bare) ||
            /..(referens|nummer|datum|villkor|adress)$/.test(bare)
          );
        };
        const parts = folded.split(/\s+/);
        if (parts.every(vocabulary)) continue;
        // Up to the next label, not into it ("Yazan (Teknikfokus) Dröjsmålsränta"): the shorter start is a candidate too.
        if (parts.length > 1 && vocabulary(parts[parts.length - 1]!)) continue;
        const next = r.ws[n];
        const gapAfter = next == null ? 10 : (words[next]!.x0 - words[ws[n - 1]!]!.x1) / cw;
        push(l.field, text, ws, r.li, [
          /\d/.test(text) ? 1 : 0,
          text.split(" ").length / 6,
          /^[A-ZÅÄÖ0-9 \-/]+$/.test(text) ? 1 : 0,
          n === r.ws.length ? 1 : 0,
          Math.min(gapAfter, 10) / 10,
          // A plain "Referens" is the buyer's only in the buyer's block: elsewhere it is a case or order number.
          l.words.length === 1 && /^referens$/.test(strip(words[l.words[0]!]!.text)) ? 1 : 0,
          inBuyerBlock(ws, r.li) || inBuyerBlock(l.words, l.line) ? 1 : 0,
        ]);
      }
    }
  }

  // The supplier's name: a stretch of a line with letters, up to a wide gap, not the buyer's. A name is often printed
  // twice (the letterhead and the footer), which counts for it.
  const names: { text: string; folded: string; seg: number[]; li: number }[] = [];
  // The buyer's block: our own name, and the lines under it (the address, a reference).
  const buyerBlock = new Set<number>();
  lines.forEach((line, li) => {
    const t = fold(line.words.map((i) => words[i]!.text).join(" "));
    if (ownNames.some((n) => t.includes(n))) for (let k = 0; k <= 4; k++) buyerBlock.add(li + k);
  });
  lines.forEach((line, li) => {
    const segs: number[][] = [];
    let cur: number[] = [];
    for (const i of line.words) {
      const prev = cur.length ? words[cur[cur.length - 1]!]! : null;
      if (prev && words[i]!.x0 - prev.x1 > 3 * cw) {
        segs.push(cur);
        cur = [];
      }
      cur.push(i);
    }
    if (cur.length) segs.push(cur);
    // A name is cut where its address or web address starts after a comma or a dash ("Quartex AB, Industrigatan 6G"),
    // and where our own name starts on the same stretch.
    const cut: number[][] = [];
    for (const seg of segs) {
      let part: number[] = [];
      for (const i of seg) {
        const t = fold(words[i]!.text);
        if (part.length && ownNames.some((n) => t.startsWith(n.trim()))) {
          cut.push(part);
          part = [];
          break;
        }
        if (t === "-" || t === "|") {
          if (part.length) cut.push(part);
          part = [];
          continue;
        }
        // "W-sektionen inom TLTH är en ideell förening": the name is what comes before the verb.
        if (t === "ar" || t === "is") {
          if (part.length) cut.push(part);
          break;
        }
        part.push(i);
        if (/,$/.test(words[i]!.text)) {
          cut.push(part);
          part = [];
        }
      }
      if (part.length) cut.push(part);
    }
    segs.push(...cut.filter((c) => !segs.some((s) => s.length === c.length && s[0] === c[0])));
    for (const seg of segs) {
      if (seg.length > 8 || seg.some((i) => labelWord.has(i))) continue;
      const text = seg
        .map((i) => words[i]!.text)
        .join(" ")
        .replace(/,$/, "");
      const folded = fold(text);
      if (/^[-*\u2022|?]/.test(text) || BOILERPLATE.test(folded)) continue;
      // A sentence is no name: three words or more, a full stop at the end, and a word that starts small.
      if (
        seg.length >= 3 &&
        /\.$/.test(text) &&
        text.split(" ").some((w) => /^[a-zåäö]/.test(w) && !SUFFIX.test(fold(w)))
      )
        continue;
      // A figure with a percent ("Moms kr 12%"), a label inside ("Verkställande direktörer: ..."), a clause
      // ("... är en ideell förening") or words that start small ("be made to the bank account") are no name.
      if (/%/.test(text) || /\S:\s+\S/.test(text) || /\s(ar|is)\s/.test(folded)) continue;
      if (
        seg.length >= 3 &&
        /^[a-zåäö]/.test(text) &&
        !SUFFIX.test(folded) &&
        text.split(" ").filter((w) => /^[a-zåäö]/.test(w)).length >= seg.length - 1
      )
        continue;
      const parts = folded.split(/[\s/]+/).map((w) => w.replace(/[.:!?]+$/, ""));
      if (
        parts.every(
          (w) =>
            HEADER_WORD.test(w) ||
            LABEL_VOCABULARY.has(w) ||
            /^\d+$/.test(w) ||
            /^[a-z]$/.test(w) ||
            /..(nummer|datum|villkor|referens)$/.test(w),
        )
      )
        continue;
      // Digits: an address or a phone number, but a year in a company's name ("Anno 1953 ... AB") is part of it.
      const year = SUFFIX.test(folded) && /^[^\d]*\b(1[89]|20)\d{2}\b[^\d]*$/.test(folded);
      if (
        !/[a-z]{2}/.test(folded) ||
        (/\d{3}/.test(folded) && !year) ||
        /@|www\.|http/.test(folded)
      )
        continue;
      if (/^(sida|page|side|blad)\b/.test(folded) || folded.replace(/[^a-z]/g, "").length < 4)
        continue;
      if (GENERIC.test(folded.replace(/\s*\(.*\)$/, ""))) continue;
      if (ADDRESS.test(folded) || buyerBlock.has(li)) continue;
      if (ownNames.some((n) => folded.includes(n))) continue;
      names.push({ text, folded, seg, li });
    }
  });
  // A name wrapped onto the next line ("Datateknologsektionen Chalmers" over "Studentkår"): the two as one, when the
  // second starts where the first does, in the same size, right under it.
  const firstOf = new Map<number, (typeof names)[number][]>();
  for (const n of names) firstOf.set(n.li, [...(firstOf.get(n.li) ?? []), n]);
  for (const n of [...names]) {
    const a = words[n.seg[0]!]!;
    const h = a.y1 - a.y0;
    for (const m of firstOf.get(n.li + 1) ?? []) {
      const b = words[m.seg[0]!]!;
      if (b.page !== a.page || Math.abs(b.x0 - a.x0) > cw) continue;
      if (Math.abs(b.y1 - b.y0 - h) > h * 0.2 || b.y0 - a.y1 > h * 0.8) continue;
      if (n.seg.length + m.seg.length > 8 || /,$/.test(n.text)) continue;
      const text = `${n.text} ${m.text}`;
      names.push({ text, folded: fold(text), seg: [...n.seg, ...m.seg], li: n.li });
    }
  }
  // A bank or a factoring company is printed beside the seller it collects for: it is the seller only when no
  // other name on the invoice is an organisation's.
  const organisation = (n: (typeof names)[number]) =>
    !INTERMEDIARY.test(n.folded) && (SUFFIX.test(n.folded) || ORG_WORD.test(n.folded));
  if (names.some(organisation)) {
    for (let k = names.length - 1; k >= 0; k--)
      if (INTERMEDIARY.test(names[k]!.folded)) names.splice(k, 1);
  }
  const nameCount = new Map<string, number>();
  for (const n of names) {
    const k = n.folded.replace(/[^a-z0-9]/g, "");
    nameCount.set(k, (nameCount.get(k) ?? 0) + 1);
  }
  // The words read as a reference's value: a person's name there is the buyer's or the seller's contact, not a company.
  const refWords = new Set(
    candidates.filter((c) => TEXT_FIELDS.includes(c.field)).flatMap((c) => c.words),
  );
  for (const n of names) {
    const line = lines[n.li]!;
    const near = labels.some(
      (l) =>
        (l.field === "supplierOrgNo" || l.field === "bankgiro" || l.field === "plusgiro") &&
        l.page === line.page &&
        Math.abs(l.line - n.li) <= 2,
    );
    push("supplierName", n.text, n.seg, n.li, [
      SUFFIX.test(n.folded) || ORG_WORD.test(n.folded) ? 1 : 0,
      near ? 1 : 0,
      (nameCount.get(n.folded.replace(/[^a-z0-9]/g, "")) ?? 0) > 1 ? 1 : 0,
      // A sentence, not a name: it ends in a full stop, or most of its words start small.
      /[.:]$/.test(n.text) ||
      n.text.split(" ").filter((w) => /^[a-zåäö]/.test(w)).length > n.seg.length / 2
        ? 1
        : 0,
      n.seg.some((i) => refWords.has(i)) ? 1 : 0,
      INTERMEDIARY.test(n.folded) ? 1 : 0,
      // The short form of a longer name on the page ("Folksam" of "Folksam ömsesidig sakförsäkring"), or the long.
      names.some((o) => o.folded.length > n.folded.length && o.folded.startsWith(n.folded + " "))
        ? 1
        : 0,
      names.some((o) => n.folded.length > o.folded.length && n.folded.startsWith(o.folded + " "))
        ? 1
        : 0,
    ]);
  }

  return candidates;
}

/** The model's score for a candidate, before it is weighed against the others and against none. */
export function scoreOf(c: Candidate, model: Partial<Model> = MODEL): number {
  const m = model[c.field];
  if (!m) return -Infinity;
  let z = 0;
  for (let k = 0; k < c.features.length; k++) z += (m.weights[k] ?? 0) * c.features[k]!;
  return z;
}

/**
 * Per field, the candidate with the best score if it beats none (the model's own score for "not printed", `none`),
 * then the fields checked against each other. A field's `score` is how much of the choice between its candidates and
 * none the chosen one has (a softmax), 0 to 1.
 */
export function decide(
  candidates: readonly Candidate[],
  model: Partial<Model> = MODEL,
): Extraction {
  const byField = new Map<FieldKey, { c: Candidate; z: number }[]>();
  for (const c of candidates) {
    const list = byField.get(c.field) ?? [];
    list.push({ c, z: scoreOf(c, model) });
    byField.set(c.field, list);
  }
  // The model is trained so that the candidates with the right value share the most (training sums their shares),
  // so a value is weighed by all of its candidates together against "not printed": a name printed on every page
  // counts for each.
  const share = new Map<Candidate, number>();
  const valueShare = new Map<string, number>();
  const noneShare = new Map<FieldKey, number>();
  const keyOf = (c: Candidate) => `${c.field}\u0000${String(c.value).toLowerCase()}`;
  for (const [f, list] of byField) {
    list.sort((a, b) => b.z - a.z);
    const none = model[f]?.none ?? 0;
    const top = Math.max(none, list[0]?.z ?? -Infinity);
    const sum = Math.exp(none - top) + list.reduce((s, x) => s + Math.exp(x.z - top), 0);
    noneShare.set(f, Math.exp(none - top) / sum);
    for (const x of list) {
      const p = Math.exp(x.z - top) / sum;
      share.set(x.c, p);
      valueShare.set(keyOf(x.c), (valueShare.get(keyOf(x.c)) ?? 0) + p);
    }
  }
  const fits = (f: FieldKey, x: { c: Candidate }) =>
    (valueShare.get(keyOf(x.c)) ?? 0) > (noneShare.get(f) ?? 1);
  const chosen = new Map<FieldKey, { c: Candidate; z: number }>();
  for (const f of FIELD_KEYS) {
    let best: { c: Candidate; z: number } | undefined;
    // The value with the largest share, by its best candidate (the list is best first).
    for (const x of byField.get(f) ?? [])
      if (!best || (valueShare.get(keyOf(x.c)) ?? 0) > (valueShare.get(keyOf(best.c)) ?? 0))
        best = x;
    if (best && fits(f, best)) chosen.set(f, best);
  }

  // A value by its label on the invoice's first page, over one on a later page: what follows the first page is a
  // specification or a reminder, whose total can be before rounding and whose contact can be someone else. An
  // invoice that prints its total only at the end of many rows (Snabbgross) has none on its first page.
  const at = (name: (typeof FEATURES)[number]) => FEATURES.indexOf(name);
  for (const field of FIELD_KEYS) {
    if (field === "supplierName") continue;
    const now = chosen.get(field);
    if (!now || now.c.features[at("laterPage")] !== 1) continue;
    const head = (byField.get(field) ?? []).find(
      (x) =>
        fits(field, x) &&
        x.c.features[at("laterPage")] === 0 &&
        (x.c.features[at("tier1")] === 1 ||
          (field !== "amount" && x.c.features[at("tier2")] === 1)) &&
        (x.c.features[at("right")] === 1 || x.c.features[at("below")] === 1),
    );
    if (head) chosen.set(field, head);
  }

  // A due date before the invoice date is one of them misread: keep the surer, and for the other the best that fits.
  const inv = chosen.get("invoiceDate");
  const due = chosen.get("dueDate");
  if (inv && due && (due.c.value as string) < (inv.c.value as string)) {
    const [keep, other, after] =
      share.get(inv.c)! >= share.get(due.c)!
        ? ([inv, "dueDate", true] as const)
        : ([due, "invoiceDate", false] as const);
    const alt = (byField.get(other) ?? []).find(
      (x) =>
        fits(other, x) &&
        (after
          ? (x.c.value as string) >= (keep.c.value as string)
          : (x.c.value as string) <= (keep.c.value as string)),
    );
    if (alt) chosen.set(other, alt);
    else chosen.delete(other);
  }

  const fields: Partial<Record<FieldKey, FieldValue>> = {};
  const found: Extraction["found"] = {};
  for (const [f, { c }] of chosen) {
    fields[f] = c.value;
    // How sure: the share of every candidate with this value, not this one alone. An amount printed three times
    // splits the share three ways, and is surer for it, not less sure.
    const sure = valueShare.get(keyOf(c)) ?? 0;
    found[f] = { value: c.value, words: c.words, label: c.label?.words ?? [], score: sure };
  }
  return { fields: fields as InvoiceTextFields, found };
}
