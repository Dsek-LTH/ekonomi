// The shape a ledger report has on the wire, shared by the server (report.ts) and the browser ledger screen.
// Imports only the BAS vocabulary so client files do not pull in the query layer.
import type { ReportKind } from "./bas";

/** SUMMED sums the cost centres away; SPECIFIED groups by them. */
export type GroupMode = "SUMMED" | "SPECIFIED";

/** The figures every line has beside its own, an account and a total alike. */
export interface ReportFigures {
  opening: number | null; // SEK, oriented, balance report only
  closing: number | null; // SEK, oriented, balance report only
  comparison: number | null; // SEK, oriented, prior year or budget
  /** SEK, oriented: the financial year's start to the period's end. Result report only. */
  accumulated: number | null;
  /** SEK, oriented: the same days a year earlier. Null unless asked for (`prior=1`). */
  prior: number | null;
  /** SEK, oriented: the prior year's start to a year before the period's end. As `prior`. */
  priorAccumulated: number | null;
}

export interface ReportAccount extends ReportFigures {
  account: string;
  accountName: string;
  amount: number; // SEK, oriented, period movement
}

export interface ReportSection extends ReportFigures {
  /** Names the section in messages (`ledger.section.<key>`, see BasSection). */
  key: string;
  accounts: ReportAccount[];
  total: number;
}

/** One per cost centre in SPECIFIED mode; a single unnamed group in SUMMED. */
export interface ReportGroup extends ReportFigures {
  costCenterCode: string | null;
  costCenterName: string | null;
  sections: ReportSection[];
  total: number;
}

export interface LedgerReport extends ReportFigures {
  kind: ReportKind;
  group: GroupMode;
  groups: ReportGroup[];
  total: number;
}
