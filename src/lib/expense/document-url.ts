// Which documents an utlägg shows in the receipt panel, in order: the utläggsräkning, then every underlag in stapling order.
// The panel gets them as stored, not merged (merging is a printing operation, done for Fortnox in lib/server/pdf-merge.ts).
// Client-safe: its sibling document.ts is `server-only`. One function, so the screens never disagree.

interface ExpenseDocumentSubject {
  id: string;
  status: string;
  /** How it was paid. Only MILEAGE matters: it has no underlag, the journey is on the cover. */
  paymentType?: string;
  /** Every underlag attached, in the reader's order (RECEIPT_ORDER): the order they are stapled
   *  behind the cover for Fortnox. Empty on an utlägg with none. */
  receipts: { id: string; mimeType: string; filename: string }[];
  updatedAt: string;
  /** Its rows, for who has signed them: an attest shows on the cover. */
  allocations?: { approvedAt?: string }[];
}

/** One document in the panel: where it is and what it is. */
interface PanelDocument {
  src: string;
  mimeType: string;
  /** Alt text, for a document that is an image. */
  filename?: string;
  /** What the panel captions it, where it stacks more than one. */
  label?: string;
}

/** One underlag's caption: "Underlag 2 - kvitto_ica.jpg", numbered once there is more than one.
 * Shared with the wizard (new-client.tsx) so unsaved documents are captioned alike. */
export function underlagCaption(
  base: string,
  index: number,
  total: number,
  filename?: string,
): string {
  const numbered = total > 1 ? `${base} ${index + 1}` : base;
  return filename ? `${numbered} - ${filename}` : numbered;
}

/** Where the utläggsräkning is. A new address whenever the page may have changed, so the panel and the browser's cache
 * never go on showing it as it was before a save or an attest. */
export function expenseCoverSrc(
  expense: Pick<ExpenseDocumentSubject, "id" | "status" | "updatedAt" | "allocations">,
): string {
  const version = [
    expense.status,
    expense.updatedAt,
    ...(expense.allocations ?? []).map((a) => a.approvedAt ?? ""),
  ].join();
  return `/api/expenses/${expense.id}/document?v=${encodeURIComponent(version)}`;
}

/** The documents for the receipt panel: the utläggsräkning first, then every underlag in the reader's order (RECEIPT_ORDER, the stapling order for Fortnox).
 * Empty with no receipt, so the empty panel can say a voucher is about to be booked with nothing behind it.
 * A draft gets its underlag and no cover (nothing attested, no reference yet, a render per open),
 * except a mileage draft, whose cover carries the journey. */
export function expenseDocuments(
  // Nullable because the booking screen holds its utlägg before narrowing away not-found.
  expense: ExpenseDocumentSubject | null | undefined,
  /** What to call the underlag when it is an image and needs alt text. */
  alt?: string,
  /** Captions for the two, passed in because this file is client-safe and knows no locales. Omitted, the stack goes uncaptioned. */
  labels?: { cover: string; underlag: string },
): PanelDocument[] {
  if (!expense) return [];

  // A milersättning has no underlag: its journey is a section of the cover. The one utlägg whose cover is shown as a draft.
  if (expense.paymentType === "MILEAGE") {
    return [{ src: expenseCoverSrc(expense), mimeType: "application/pdf" }];
  }

  if (expense.receipts.length === 0) return [];

  const underlag: PanelDocument[] = expense.receipts.map((r, i) => ({
    src: `/api/receipts/${r.id}`,
    mimeType: r.mimeType || "image/jpeg",
    filename: alt,
    label: labels?.underlag
      ? underlagCaption(labels.underlag, i, expense.receipts.length, r.filename)
      : undefined,
  }));
  if (expense.status === "DRAFT") return underlag;

  return [
    {
      src: expenseCoverSrc(expense),
      mimeType: "application/pdf",
      label: labels?.cover,
    },
    ...underlag,
  ];
}
