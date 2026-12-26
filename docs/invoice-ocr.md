# Reading a levfaktura (2026-12-22)

A supplier invoice's fields read off its document, to prefill the invoice and to mark on the document where each was
found. Reading happens on our own server and nowhere else: invoices carry names, account numbers and addresses, and no
outside OCR or AI service sees them.

## Fields

| Field | Column | What it is |
|---|---|---|
| Fakturadatum | `invoiceDate` | |
| Förfallodatum | `dueDate` | Also "Betalning oss tillhanda" and "Vid betalning efter ... dröjsmålsränta". |
| Belopp | `amount` | What is to be paid, in öre. Never a subtotal ("Totalsumma netto"). |
| Öresutjämning | `rounding` | As printed, signed. |
| OCR | `ocr` | Only with a valid modulus 10 check digit. A supplier's invoice number printed as "OCR" is no OCR: the invoice number is paid by (the user's rule, 2026-12-22). |
| Fakturanummer | `invoiceNumber` | |
| Er referens (printed) | `ourReference` | Ours: who at the section it concerns, or the cost centre code we asked for. |
| Vår referens (printed) | `yourReference` | The supplier's contact. Fortnox calls it YourReference. |
| Leverantör | `supplierName` | Used only when the register has no match, see below. |
| Bankgiro, plusgiro, org.nr | `bankgiro`, `plusgiro`, `supplierOrgNo` | Org.nr also from a VAT number (SE...01). |

The two references are named as the supplier prints them, so they cross over: their "Er referens" is our reference.
`costCenterSuggestionFor` reads the cost centre code from `ourReference`. The migration
`20261222120000_invoice_references_as_printed` moved what earlier scans had put in `yourReference`.

The supplier's name comes from the Fortnox register when an org.nr, bankgiro or plusgiro on the document matches a
supplier there (`supplierMatcher`). Those three are right on every invoice in the validation and test sets, so the
printed name only counts for a supplier not in Fortnox yet.

## How it reads

1. **Text.** A PDF's text layer (`pdfRows`, split into words by `wordsOfRow`), or our OCR (`docker/ocr`, RapidOCR with
   PP-OCRv6 small) for a photo or a scanned PDF. The OCR service returns each word's box. A text layer is read
   whole up to 12 pages, the OCR up to 5 (a page costs it about 1.6 s). Of a longer PDF both read the first three
   pages and the last two, since an invoice of many rows (Snabbgross) prints its total only at the end.
2. **Scanner layers.** A scan whose scanner laid its own OCR text over the picture (invisible text over an image,
   `pdfHasHiddenText`) is read by our OCR too. So is a text layer that gives fewer than three of amount, dates,
   invoice number and bankgiro. The surer of the two readings is kept (`readingOf`).
3. **Labels.** `lib/domain/invoice-extract/lexicon.ts` lists the labels in Swedish, English and Danish, in three tiers
   (tier 1 is unambiguous). A label written with a colon or full stop needs it on the page: "Att:" is a label, "att" in
   a sentence is not.
4. **Candidates.** Every value of the right shape (dates, amounts, numbers), each with the label that suits it best:
   to its right on the line, or under it within three lines. Org.nr, bankgiro and plusgiro must pass their Luhn check
   digit, and a postcode before its town is no invoice number. Dashes are normalised first: some PDFs print a dash as
   a hyphen, a soft hyphen and a U+2010 in a row, and LaTeX PDFs set "ö" as "o" with a loose accent beside it
   (`withAccents` in `pdf-text.ts` puts it back).
   - The machine line at the foot of a bankgiro or plusgiro slip ("# OCR # kronor öre check > account #41#") gives
     OCR, amount and account, with a feature of their own.
   - A reference is the words beside or under its label, up to a long gap. Every start of it is a candidate too, so
     the model can stop before the next label ("Yazan (Teknikfokus) Dröjsmålsränta"). A value made only of label
     words, an address, a phone number at the end and one that ends in a label word are left out. A plain "Referens"
     and a value in our own address block (the buyer's) are features: those are often a case number.
   - A supplier name is a stretch of a line, cut at a comma, a dash, our own name and a verb ("... är en ideell
     förening"). Sentences, label words, figures with a percent, payment intermediaries (Svea, Klarna, Billie and
     the banks, when another name is a company) and boilerplate are left out. A name wrapped over two lines is joined.
5. **Choice.** A linear model per field scores each candidate on 24 features (where it stands to its label, the
   label's tier, a check digit, its place on the page, eight slots of the field's own) against a learnt score for "not
   on this invoice". The value whose candidates together score highest wins, if they beat that. A due date before the
   invoice date is dropped. A value by a strong label on the invoice's first page wins over one on a later page, which
   belongs to a specification stapled behind it (often before rounding). This holds for every field but the name.
   The weights are in `model.json`, numbers only.
6. **Marks.** Each field is marked on the words of its value (`markOfWords`), not on its whole line.

## Where it is used (2026-12-22, read at triage since the same day)

- **When triage makes an invoice of it.** A document is not read as it arrives. It is read once it is on
  /invoices/new, picked from the Inkorg or uploaded there (the user's choice, 2026-12-22), by
  `POST /api/supplier-invoice-documents/[id]/scan`. The answer streams each step (`lib/receipt-read-steps.ts`), shown
  in one line over the form (`components/receipt/reading-status.tsx`), as the utlägg form shows its receipt's. What is
  read fills every field nobody has typed in and is kept on the document (`scanDocumentNow` in
  `lib/server/invoice-documents.ts`), so it is read once. One that gives nothing is not kept and is read again next
  time. A document added to an existing invoice is read when the invoice's facts are asked for (`readInvoiceScan`).
- **Inkorg.** A table of the documents waiting, oldest first: file name, sender, arrival and file type. A click opens
  one in the panel, and Skapa opens /invoices/new with it. The unit a cost centre code or unit name in the printed
  "Er referens", the forwarder's note or the subject points at is a suggestion there, for who is to fördela it.
  A document in the Inkorg goes to nobody until somebody makes the invoice there (the user's choice, 2026-12-22).
  Only a mail whose note settles the unit skips the Inkorg (docs/gmail-inbound.md).
- **Fördela (the unit).** The unit confirms or corrects what it can vouch for: amount, öresutjämning, due date,
  invoice date, invoice number and both references, each marked on the document. What it sends is its own and leaves
  `prefilled`. A field it leaves empty stays empty.
- **Kontera (the treasurer).** Who is paid stays the treasurer's: supplier, bankgiro, plusgiro and OCR, filled from
  the scan and marked as read. The bankgiro and plusgiro shown are the register's once a supplier is picked, and one
  on the document that differs is a warning on the supplier and again at send (`giroMismatch`).
- **No confidence threshold.** On validation the few wrong values are as sure as the right ones: keeping only values
  above 0.9 drops 65 right ones and 2 of 8 wrong ones. So every value read is shown, as a suggestion to check.

## To do

- **A model of how we bookkeep.** Learn from the vouchers already exported (supplier, what it was for, cost centre,
  account, project, VAT) and suggest the kontering, as the scan suggests the facts. A future problem, the user's
  idea (2026-12-22). The account suggestion today is from history alone (`accountSuggestionsFor`).
- **Duplicates at the door.** The same supplier and invoice number as an invoice already in the system, or a
  reminder for one, flagged in the Inkorg.

## Data

Kept outside the repo, in `~/ekonomi-invoice-data`, since the documents are real invoices:

- `pnpm invoices:dataset` fetches every supplier invoice and its files from Fortnox (archive scope): 1503 invoices,
  1110 with files, 2022 to 2026.
- `labels/`: 482 invoices, at most 6 per supplier, read and labelled with what is printed, not what Fortnox has.
  233 were labelled first, 249 more on 2026-12-22 by subagents following the same rules, checked against Fortnox
  and against what the model reads. `LABELLING.md` there has the rules for the unclear cases. The labelling found many bookings
  that differ from the document: rounding booked as 0, swapped references, a reminder's amount or OCR booked in place
  of the invoice's, outdated supplier names.
- `split.json`: by supplier, 285 train, 135 validation, 53 test (an invoice keeps its set when more are labelled). Validation and test hold only suppliers training
  never saw, so they measure new layouts.

```
pnpm invoices:bench --split validation [--show all]
pnpm invoices:train
pnpm invoices:bench --split test --really
```

## Results

A value counts as right only when it is exactly what is printed. "Filled, not printed" is a value given where the
invoice has none.

| Field | Train (285) | Validation (135) | Test (53) |
|---|---|---|---|
| Invoice date | 100 % | 99 % | 98 % |
| Due date | 99 % | 99 % | 100 % |
| Amount | 99 % | 100 % | 94 % |
| Rounding | 99 % | 100 % | 100 % |
| OCR | 98 % | 96 % | 97 % |
| Invoice number | 99 % | 98 % | 94 % |
| Our reference | 91 % | 94 % | 79 % |
| Their reference | 98 % | 97 % | 94 % |
| Supplier name | 90 % | 90 % | 81 % |
| Bankgiro | 99 % | 100 % | 100 % |
| Plusgiro | 93 % | 100 % | 100 % |
| Org.nr | 97 % | 99 % | 87 % |
| **All fields right** | 98 % (3339 of 3420) | 98 % (1585 of 1620) | 94 % (596 of 636) |
| **Filled wrong** | 2 % | 1 % | 3 % |

2026-12-22, after the second round of labels. The test set was run once, at the end. Before that day's work the
same reader had 95 % right and 3 % filled wrong on validation (the smaller split then). The parser before it
(`lib/domain/invoice-text.ts`, removed) had 64 % right and 6 % filled wrong, and read neither rounding, the supplier's
reference nor the name.

Validation and test hold only suppliers training never saw. Test is the lower of the two: it is small (53 invoices
from 23 suppliers), so one supplier with a hard layout moves it several points.

Time, on a MacBook: a text PDF 7 to 12 ms to read, a scan or photo about 4 s (the OCR, about 1.6 s on the cluster as
for receipts), and 8 to 12 ms to choose the fields.

## Left

- Supplier names printed only as a logo (Åke P Fågel & Vilt, Mässservice, A3). No text to read: the register gives
  them once the supplier is known.
- A legal name against the short form printed big ("Teknologkåren vid LTH" against "... vid Lunds Tekniska
  Högskola", "Folksam" against "Folksam ömsesidig sakförsäkring"). Which one is right is the register's business.
- Person names on webshop invoices (the buyer on a Klarna or IKEA invoice) still win sometimes.
- OCR words glued together ("Fakturanr12345") are not split: it would move the word indexes the marks use.
- Measure the timing on the cluster.

## Receipts (2026-12-22)

- `pnpm receipts:dataset` downloads the receipts of booked utlägg from Fortnox for a later receipt model: vouchers
  2025 and 2026 whose text holds a student id (`ab1234cd-s`), each file with its voucher rows, into
  `~/ekonomi-receipt-data` (outside the repo). Read only. 1249 receipts on the first run.
- `lib/domain/receipt-rows.ts` reads a receipt's rows (what was bought and its price) from its words, leaving out
  totals, moms and payment. `POST /api/receipt-rows` reads a file and stores nothing.
- On a new utlägg split over two or more cost centres, the receipt's rows are listed under the fördelning. Each row
  has one button per fördelning row, and a fördelning row's amount becomes the sum of the rows given to it. On the
  receipt each row is marked in the colour of its fördelning row, and only shown, since a click there belongs to the
  viewer (`components/receipt/use-receipt-rows.ts`, `receipt-rows-list.tsx`).
- A levfaktura gets the same list once it is split, on `/invoices/new` and on its fördelning
  (`/invoices/[id]/allocate`). Its rows are kept with the scan at triage (`InvoiceScan.rows`, `lib/server/document-rows.ts`)
  and fetched when it is split (`GET /api/supplier-invoice-documents/[id]/rows`), so it is not read twice. One
  scanned before rows were kept is read for them then. Raise `ROWS_VERSION` when rows or moms are read better. The row reader finds two or more rows on 836 of 1226 cached invoices.
- An invoice prints its rows without moms, mostly, so they get theirs (`lib/domain/invoice-vat.ts`, through
  `/api/receipt-rows?kind=invoice`). A row printing its rate ("25 %") gets it, unless its sum already has it (unit
  price times quantity with moms). The rest share the moms table's moms ("Momspliktigt belopp" over "Moms 12%"): one
  rate goes to all. With two rates: the rows that make up one base exactly, when only one set of them does. Else the
  split nearest to what the names say that makes both bases exactly, with at most three rows changed (`closestSplit`).
  Else any split that makes the bases with the fewest rows changed (`nearestSplit`), the changed rows marked uncertain. Rows
  that do not add up (one misread or missing) get a rate by their names and are all marked uncertain. A row only ever
  gets a rate the invoice has, never a blend. The reader can set the rate of one row or of several picked ones
  (`lib/domain/row-vat.ts`). Pant goes at 0 %
  when the table has a 0 % base the pant rows make up. A rate in a row's name ("GRÄDDFIL 12%", its fat) is no rate:
  it must stand after the unit price, and be one the table has. On 164 of 173 cached two-rate invoices every base is made up
  exactly and for certain, 2 have several ways, and on 7 the rows do not add up. The 0 % base is mostly the return
  crates (RETURLÅDA), while the pant on cans and bottles follows the rate of the drink. With one rate, rows not adding up to its base
  are left as printed. On 821 cached invoices with rows, they
  matched what Fortnox paid on 128 before and 481 after, none worse. The VAT lines ("Momspl. belopp", "Momsbelopp")
  and a group's sum under its rows are no rows (receipts: rows matching the total went from 275 to 324 of 885).
