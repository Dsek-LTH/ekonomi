// The words a levfaktura labels its fields with, Swedish and English, as `fold` leaves them (lowercase, no
// diacritics). Each is a sequence of words. `tier` is how surely the label means the field: 1 always does ("Att
// betala"), 3 may mean something else ("Summa" over a subtotal). What a tier is worth is learnt (model.json,
// scripts/invoice-train.ts).
export type FieldKey =
  | "invoiceDate"
  | "dueDate"
  | "amount"
  | "rounding"
  | "ocr"
  | "invoiceNumber"
  | "ourReference"
  | "yourReference"
  | "supplierName"
  | "bankgiro"
  | "plusgiro"
  | "supplierOrgNo";

export const FIELD_KEYS: readonly FieldKey[] = [
  "invoiceDate",
  "dueDate",
  "amount",
  "rounding",
  "ocr",
  "invoiceNumber",
  "ourReference",
  "yourReference",
  "supplierName",
  "bankgiro",
  "plusgiro",
  "supplierOrgNo",
];

export interface LabelWord {
  field: FieldKey;
  /** The words, folded. A word ending in `*` matches any word starting with it. */
  words: string[];
  tier: 1 | 2 | 3;
}

const L = (field: FieldKey, tier: 1 | 2 | 3, ...phrases: string[]): LabelWord[] =>
  phrases.map((p) => ({ field, tier, words: p.split(" ") }));

export const LEXICON: readonly LabelWord[] = [
  ...L(
    "invoiceDate",
    1,
    "fakturadatum",
    "faktura datum",
    "invoice date",
    "fakturadato",
    "fakt.datum",
    "fakt datum",
  ),
  ...L(
    "invoiceDate",
    2,
    "fakturadag",
    "utskriftsdatum",
    "fakturerad",
    "date of issue",
    "issue date",
  ),
  ...L("invoiceDate", 3, "datum", "date", "dato"),

  ...L(
    "dueDate",
    1,
    "forfallodatum",
    "forfallodag",
    "forfallo datum",
    "forf.datum",
    "forf. datum",
    "due date",
    "betala senast",
    "betalas senast",
    "att betala senast",
    "sista betalningsdag",
    "sista betaldag",
    "sista betalningsdatum",
    "oss tillhanda",
    "payment due",
    "forfaldsdato",
  ),
  ...L("dueDate", 2, "forfaller", "betalningsdatum", "vid betalning efter", "forfald", "due"),

  ...L(
    "amount",
    1,
    // A credit note's: what the buyer gets back.
    "att erhalla",
    "er tillgodo",
    "summa tillgodo",
    "ert tillgodohavande",
    "att fa tillbaka",
    "totalsumma brutto",
    "summa inkl moms",
    "totalt inkl moms",
  ),
  ...L(
    "amount",
    1,
    "att betala",
    "summa att betala",
    "totalt att betala",
    "belopp att betala",
    "att erlagga",
    "amount due",
    "total due",
    "balance due",
    "amount to pay",
    "at betale",
  ),
  ...L(
    "amount",
    2,
    "totalbelopp",
    "totalsumma",
    "total amount",
    "fakturabelopp",
    "slutsumma",
    "total inkl moms",
    "summa sek",
    "totalt sek",
    "total sek",
    "belopp sek",
    "summa kr",
    "totalt kr",
  ),
  ...L("amount", 3, "summa", "totalt", "total", "belopp"),

  ...L(
    "rounding",
    1,
    "oresutjamning",
    "oresavrundning",
    "oresavr",
    "oresav",
    "oresutj",
    "avrundning",
    "rounding",
  ),
  ...L("rounding", 2, "avrundat"),

  ...L(
    "ocr",
    1,
    "ocr",
    "faktura/ocr",
    "ocr-nummer",
    "ocr-nr",
    "ocr nr",
    "ocrnr",
    "ocr-referens",
    "betalningsreferens",
    "anges vid betalning",
    "ange nr:",
    "vanlig ange nr:",
    "faktura/ocr nr",
    "faktura/ocr-nummer",
    "ocr-referensnr",
    "ocr-referensnummer",
    "fakturanr (ocr)",
    "fakturanummer (ocr)",
    "referensnummer",
  ),
  ...L(
    "ocr",
    2,
    "meddelande vid betalning",
    "referens vid betalning",
    "vid betalning ange",
    "ange vid betalning",
    "payment reference",
    "reference number",
    "skriv detta nummer",
    "meddelande anges vid betalning",
  ),

  ...L(
    "invoiceNumber",
    1,
    "fakturanummer",
    "fakuturanummer",
    "faktura/ocr",
    "ocr / fakturanummer",
    "ocr/fakturanummer",
    "fakturanummer/ocr",
    "fakturanummer / ocr",
    "faktura/ocr-nummer",
    "fakturanr (ocr)",
    "fakturanr",
    "faktura nr",
    "fakt nr",
    "fakt.nr",
    "faktnr",
    "invoice no",
    "invoice number",
    "invoice #",
    "kreditfakturanummer",
  ),
  ...L(
    "invoiceNumber",
    2,
    "faktura",
    "invoice",
    "nr",
    "nummer",
    "kreditfaktura",
    "avinummer",
    "fakturanr/ocr",
  ),

  ...L(
    "ourReference",
    1,
    "er referens",
    "er ref",
    "ert ref",
    "your reference",
    "your ref",
    "fakturareferens",
    "kundreferens",
    "er orderreferens",
    "er markning",
  ),
  ...L(
    "ourReference",
    2,
    "bestallare",
    "rekvisitionsnummer",
    "rekv.nr",
    "rekv nr",
    "markning",
    "att:",
    "att.",
    "attn",
    "referens",
    "kontaktperson",
    "bestallt av",
    "ert ordernr",
    "ert ordernummer",
    "er order",
    "order ref",
  ),

  ...L("yourReference", 1, "var referens", "var ref", "our reference", "our ref"),
  ...L("yourReference", 2, "saljare", "handlaggare", "kontaktperson", "seller", "salesperson"),

  ...L("bankgiro", 1, "bankgiro", "bankgironr", "bankgironummer", "bg", "bg-nr", "bg nr"),
  ...L(
    "plusgiro",
    1,
    "plusgiro",
    "postgiro",
    "pg",
    "pg-nr",
    "postgironr",
    "plusgironr",
    "plusgirokonto",
    "postgirokonto",
  ),
  // One label for both, the number printed under it either.
  ...L("bankgiro", 2, "bankgiro/postgiro", "bankgiro/plusgiro", "bg/pg"),
  ...L("plusgiro", 2, "bankgiro/postgiro", "bankgiro/plusgiro", "bg/pg"),

  ...L(
    "supplierOrgNo",
    1,
    "org.nr",
    "org nr",
    "orgnr",
    "organisationsnummer",
    "organisationsnr",
    "org.nummer",
    "org-nr",
  ),
  ...L(
    "supplierOrgNo",
    2,
    "vat",
    "vat-nr",
    "vat nr",
    "momsreg.nr",
    "momsregnr",
    "momsregistreringsnummer",
    "vat no",
    "moms nr",
    "momsnr",
    "reg no",
    "reg.no",
    "reg. nr",
    "registration no",
  ),

  ...L("supplierName", 2, "saljare:", "leverantor", "fran:", "styrelsens sate"),
];
