// What an intäktsräkning says, as plain data for the typesetter (lib/income/typst/intakt.typ):
// strings already in Swedish and formatted, like lib/expense/cover/types.ts. One document per day
// and source, matching the voucher.

import { oreToSEK } from "@/lib/domain/money";
import type { IncomeLineKind } from "@/lib/domain/types";
import { formatNumber } from "@/lib/ui/format";
import { byCodePoint, productRows } from "./product-groups";
import { buildDayVoucherLines } from "./voucher";

/** One sold line, as the document is built from it. Amounts in öre. */
export interface DocumentSourceLine {
  kind: IncomeLineKind;
  /** The verksamhet as the document names it. Null on a fee. */
  unitName: string | null;
  name: string;
  variant: string | null;
  account: string;
  accountName: string;
  costCenter: { id: string; code: string; name: string } | null;
  quantity: number;
  unitPrice: number;
  discount: number;
  total: number;
}

export interface DocumentSource {
  source: "ZETTLE" | "SWISH";
  /** ISO date of the day sold. */
  date: string;
  /** ISO date the document was made. */
  created: string;
  /** Who reviewed the day against this document and approved it. */
  attestation: { name: string; studentId: string | null };
  lines: readonly DocumentSourceLine[];
  /** The day's hand-written kontering, when that is what gets booked. Without the clearing row. */
  kontering?: readonly DocumentVoucherRow[] | null;
}

/** One row of a hand-written kontering. Amounts in öre. */
export interface DocumentVoucherRow {
  account: string;
  accountName: string;
  costCenter: { code: string; name: string } | null;
  debit: number;
  credit: number;
}

type DocumentRow =
  | { kind: "group"; name: string }
  | {
      kind: "line";
      label: string;
      indented: boolean;
      quantity: string;
      unitPrice: string;
      discount: string;
      total: string;
    };

/** One account inside a section, with its sum, as the review screen groups it. */
interface DocumentAccount {
  account: string;
  name: string;
  total: string;
  rows: DocumentRow[];
}

interface DocumentSection {
  title: string;
  total: string;
  accounts: DocumentAccount[];
}

export interface IncomeDocumentData {
  paymentType: "Zettle" | "Swish";
  date: string;
  created: string;
  attestation: { name: string; studentId: string };
  /** One per verksamhet that sold something, by name. */
  sections: DocumentSection[];
  /** The day's Zettle fees, or null on a day with none. */
  fees: DocumentSection | null;
  /** The voucher's rows in words and in its order, all but the clearing row. */
  distribution: { account: string; name: string; costCenter: string; amount: string }[];
  salesTotal: string;
  /** What the clearing account moves by: sales less fees. */
  total: string;
  /** Whether any line carries a discount, which is when the column is drawn. */
  discounts: boolean;
}

/** "1 234,50": the unit is said once in each column's heading. */
const kr = (ore: number) => formatNumber(oreToSEK(ore), 2, 2);

const rowsOf = (lines: readonly DocumentSourceLine[]): DocumentRow[] =>
  productRows(lines).map((row) =>
    row.kind === "group"
      ? { kind: "group", name: row.name }
      : {
          kind: "line",
          label: row.label,
          indented: row.indented,
          quantity: String(row.line.quantity),
          unitPrice: kr(row.line.unitPrice),
          discount: row.line.discount ? kr(row.line.discount) : "",
          total: kr(row.line.total),
        },
  );

const sum = (lines: readonly DocumentSourceLine[]) => lines.reduce((s, l) => s + l.total, 0);

/** A section's lines by account with sums: the same grouping as lib/income/sold-lines.ts. */
function accountsOf(lines: readonly DocumentSourceLine[]): DocumentAccount[] {
  const byAccount = new Map<string, DocumentSourceLine[]>();
  for (const line of lines) {
    const group = byAccount.get(line.account);
    if (group) group.push(line);
    else byAccount.set(line.account, [line]);
  }
  return [...byAccount.keys()].sort(byCodePoint).map((account) => {
    const group = byAccount.get(account)!;
    return {
      account: account || "-",
      name: group[0].accountName,
      total: kr(sum(group)),
      rows: rowsOf(group),
    };
  });
}

/** The rows the day is booked with: the hand-written kontering, else the ones the lines give (lib/income/voucher.ts). */
function voucherRowsOf({ lines, kontering }: DocumentSource): readonly DocumentVoucherRow[] {
  if (kontering) return kontering;
  const accountName = new Map(lines.map((l) => [l.account, l.accountName]));
  const costCenter = new Map(lines.map((l) => [l.costCenter?.id, l.costCenter]));
  const CLEARING = "clearing";
  return buildDayVoucherLines({
    lines: lines.map((l) => ({
      account: l.account,
      costCenterId: l.costCenter?.id ?? null,
      total: l.total,
    })),
    total: lines.reduce((s, l) => s + l.total, 0),
    clearingAccount: CLEARING,
    accountName: (n) => accountName.get(n) ?? "",
  })
    .filter((r) => r.account !== CLEARING)
    .map((r) => ({ ...r, costCenter: costCenter.get(r.costCenterId ?? undefined) ?? null }));
}

export function buildIncomeDocumentData(source: DocumentSource): IncomeDocumentData {
  const sales = source.lines.filter((l) => l.kind === "SALE");
  const fees = source.lines.filter((l) => l.kind === "FEE");

  // Verksamheter by name.
  const byUnit = new Map<string, DocumentSourceLine[]>();
  for (const line of sales) {
    const unit = line.unitName ?? "";
    const group = byUnit.get(unit);
    if (group) group.push(line);
    else byUnit.set(unit, [line]);
  }
  const sections = [...byUnit.keys()]
    .sort((a, b) => a.localeCompare(b, "sv"))
    .map((unit) => {
      const lines = byUnit.get(unit)!;
      return { title: unit || "-", total: kr(sum(lines)), accounts: accountsOf(lines) };
    });

  const distribution = voucherRowsOf(source).map((r) => ({
    account: r.account,
    name: r.accountName,
    costCenter: r.costCenter ? `${r.costCenter.code} - ${r.costCenter.name}` : "-",
    amount: kr(r.credit - r.debit),
  }));

  return {
    paymentType: source.source === "SWISH" ? "Swish" : "Zettle",
    date: source.date,
    created: source.created,
    attestation: {
      name: source.attestation.name,
      studentId: source.attestation.studentId?.trim() || "-",
    },
    sections,
    fees:
      fees.length > 0
        ? { title: "Zettleavgifter", total: kr(sum(fees)), accounts: accountsOf(fees) }
        : null,
    distribution,
    salesTotal: kr(sum(sales)),
    total: kr(sum(source.lines)),
    discounts: source.lines.some((l) => l.discount !== 0),
  };
}
