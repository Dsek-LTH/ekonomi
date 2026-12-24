import "server-only";

// What the app counts as left in each area of a year's bokslut. Shown on the area's card as help, never used to
// decide whether the task is done: that is the skattmästare's to say.
import type { ReviewPass } from "@/lib/closing/review";
import type { ReconciliationState } from "@/lib/closing/reconciliation";
import { CLOSING_AREAS, type AreaPart } from "@/lib/closing/tasks";
import { getClosingProgress, type ClosingYear } from "@/lib/data/closing";
import { getBalanceAccounts } from "@/lib/data/closing-accounts";
import type { ClosingArea } from "@/lib/domain/types";
import { previewBoardInvoices } from "@/lib/server/board-invoices";
import { prisma } from "@/lib/server/db";
import { loadPosting } from "@/lib/server/stock-posting";
import { STOCK_SLUGS, stockPath } from "@/lib/stock/stocks";

const range = (year: ClosingYear) => ({
  gte: new Date(`${year.fromDate}T00:00:00.000Z`),
  lte: new Date(`${year.toDate}T00:00:00.000Z`),
});

/** Split by where it is, so every part links to a list of just those. The lists follow the header's räkenskapsår, which is this year. */
const AREAS: Record<ClosingArea, (year: ClosingYear) => Promise<AreaPart[]>> = {
  async EXPENSES(year) {
    // Drafts are not a claim on the section until sent in.
    const rows = await prisma.expense.groupBy({
      by: ["status"],
      where: { purchaseDate: range(year) },
      _count: { _all: true },
    });
    const of = (status: string) => rows.find((r) => r.status === status)?._count._all ?? 0;
    const list = (tab: string) => `/expenses?scope=all&tab=${tab}`;
    return [
      // The tab holds drafts as well, so the returned ones are sorted first.
      {
        key: "returned",
        count: of("CHANGES_REQUESTED"),
        href: `${list("draft")}&sort=status&dir=desc`,
      },
      { key: "attest", count: of("PENDING_APPROVAL"), href: list("attest") },
      { key: "book", count: of("APPROVED"), href: list("book") },
      { key: "export", count: of("BOOKED"), href: list("export") },
    ];
  },

  async CARDS(year) {
    // Refunds too: money back on a card is booked with an utlägg of its own.
    const count = await prisma.bankTransaction.count({
      where: {
        transactionDate: range(year),
        matchedExpense: { is: null },
      },
    });
    return [{ key: "purchases", count, href: "/bank?scope=all&tab=unaccounted" }];
  },

  async SUPPLIER_INVOICES(year) {
    // By invoice date, or by arrival while none is read, as Fakturor counts a year.
    const during = range(year);
    const arrived = { gte: during.gte, lt: new Date(during.lte.getTime() + 86_400_000) };
    const [rows, inbox] = await Promise.all([
      prisma.supplierInvoice.groupBy({
        by: ["status"],
        where: { OR: [{ invoiceDate: during }, { invoiceDate: null, createdAt: arrived }] },
        _count: { _all: true },
      }),
      // A document has no date until somebody makes an invoice of it, so everything that came by the year's end.
      prisma.supplierInvoiceDocument.count({
        where: { invoiceId: null, createdAt: { lt: arrived.lt } },
      }),
    ]);
    const of = (...statuses: string[]) =>
      rows.reduce((n, r) => (statuses.includes(r.status) ? n + r._count._all : n), 0);
    const list = (tab: string) => `/invoices?scope=all&tab=${tab}`;
    return [
      { key: "inbox", count: inbox, href: "/inbox" },
      {
        key: "attest",
        count: of("ASSIGNED", "PENDING_APPROVAL", "CHANGES_REQUESTED"),
        href: list("attest"),
      },
      { key: "book", count: of("APPROVED"), href: list("book") },
      { key: "export", count: of("BOOKED"), href: list("send") },
    ];
  },

  async INCOME(year) {
    const rows = await prisma.incomeReport.groupBy({
      by: ["source", "status"],
      where: { date: range(year) },
      _count: { _all: true },
    });
    const of = (swish: boolean, status: string) =>
      rows.reduce(
        (n, r) => ((r.source === "SWISH") === swish && r.status === status ? n + r._count._all : n),
        0,
      );
    return [
      { key: "zettleBook", count: of(false, "DRAFT"), href: "/income/zettle?tab=book" },
      { key: "zettleExport", count: of(false, "BOOKED"), href: "/income/zettle?tab=export" },
      { key: "swishBook", count: of(true, "DRAFT"), href: "/income/swish?tab=book" },
      { key: "swishExport", count: of(true, "BOOKED"), href: "/income/swish?tab=export" },
    ];
  },

  async BOARD(year) {
    const members = await previewBoardInvoices(year);
    const href = "/board/invoices";
    return [
      { key: "boardToInvoice", count: members.filter((m) => m.lines.length > 0).length, href },
      {
        key: "boardUnsent",
        count: members.flatMap((m) => m.invoices).filter((i) => i.documentNumber === null).length,
        href,
      },
    ];
  },

  async STOCK(year) {
    return (await Promise.all([stocktakes(year), stockPosting(year)])).flat();
  },

  async RECONCILIATION(year) {
    const [accounts, synced] = await Promise.all([getBalanceAccounts(year), ledgerSynced(year)]);
    const of = (state: ReconciliationState) => accounts.filter((a) => a.state === state).length;
    return [
      // A ledger without balances did not sync all the way. It is not a year with nothing to reconcile.
      { key: "sync", count: synced && accounts.length > 0 ? 0 : 1, href: "/admin/fortnox" },
      { key: "accountsChanged", count: of("changed"), href: "/closing/accounts?tab=changed" },
      { key: "accountsOpen", count: of("open"), href: "/closing/accounts?tab=open" },
    ];
  },

  async REVIEW(year) {
    const { byPick } = await getClosingProgress(year);
    return (["PREPARER", "AUDITOR"] as const satisfies readonly ReviewPass[]).flatMap((pass) => {
      const list = (pick: string) => `/closing/vouchers?pass=${pass}&picks=review:${pick}`;
      const picks = byPick[pass];
      return [
        { key: "vouchersQuestion", count: picks.QUESTION, href: list("QUESTION"), pass },
        { key: "vouchersChanged", count: picks.changed, href: list("changed"), pass },
        { key: "vouchersUnreviewed", count: picks.unreviewed, href: list("unreviewed"), pass },
      ] satisfies AreaPart[];
    });
  },
};

async function stocktakes(year: ClosingYear): Promise<AreaPart[]> {
  // Within two weeks of year end either way (nobody counts the shelf on New Year's Eve). Every stock in use.
  const end = new Date(`${year.toDate}T00:00:00.000Z`);
  const days = (n: number) => new Date(end.getTime() + n * 86_400_000);
  return Promise.all(
    STOCK_SLUGS.map(async (stock): Promise<AreaPart> => {
      const [used, counted] = await Promise.all([
        stockUsedBy(stock, year),
        prisma.stockEntry.findFirst({
          where: {
            product: { stockId: stock },
            kind: "COUNT",
            occurredAt: { gte: days(-14), lte: days(14) },
          },
          select: { id: true },
        }),
      ]);
      return {
        key: "stocktake",
        count: used && !counted ? 1 : 0,
        href: stockPath(stock, "/stocktake"),
        stock,
      };
    }),
  );
}

async function stockPosting(year: ClosingYear): Promise<AreaPart[]> {
  const parts = await Promise.all(
    STOCK_SLUGS.map(async (stock): Promise<AreaPart[]> => {
      const [used, posting] = await Promise.all([stockUsedBy(stock, year), loadPosting(stock)]);
      if (!used) return [];
      // Nothing can be said to be booked while the stock is not booked at all.
      if (!posting.startsOn) return [{ key: "stockOff", count: 1, href: "/admin/stock", stock }];
      const href = stockPath(stock, "/bookkeeping");
      const inYear = (date: string) => year.fromDate <= date && date <= year.toDate;
      return [
        {
          key: "stockDays",
          count: posting.days.filter((d) => inYear(d.date)).length,
          href,
          stock,
        },
        {
          key: "stockCorrections",
          count: posting.corrections?.buckets.some((b) => inYear(b.date)) ? 1 : 0,
          href,
          stock,
        },
      ];
    }),
  );
  return parts.flat();
}

/** Synced after the last export. Changes booked by hand in Fortnox afterwards are invisible to the app. */
async function ledgerSynced(year: ClosingYear): Promise<boolean> {
  const last = await prisma.verification.aggregate({ _max: { exportedAt: true } });
  const exportedAt = last._max.exportedAt;
  return year.lastSyncAt !== null && (!exportedAt || exportedAt.toISOString() <= year.lastSyncAt);
}

/** Whether anything has ever been in the stock by the end of the year. One nobody uses asks nothing of the bokslut. */
async function stockUsedBy(stock: string, year: ClosingYear): Promise<boolean> {
  const entry = await prisma.stockEntry.findFirst({
    where: { product: { stockId: stock }, occurredAt: { lte: range(year).lte } },
    select: { id: true },
  });
  return entry !== null;
}

/** What is left in every area, without the parts that have nothing. */
export async function getAreaParts(year: ClosingYear): Promise<Record<ClosingArea, AreaPart[]>> {
  const entries = await Promise.all(
    CLOSING_AREAS.map(async (area) => [area, (await AREAS[area](year)).filter((p) => p.count > 0)]),
  );
  return Object.fromEntries(entries) as Record<ClosingArea, AreaPart[]>;
}
