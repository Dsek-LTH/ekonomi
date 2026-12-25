import "server-only";

// The board's tab, read: what there is to take, what each member has taken, and what they owe. See docs/stock.md.
import { prisma } from "@/lib/server/db";
import { holdingWhere, rolesWith } from "@/lib/server/access";
import type { BoardInvoiceLineDto } from "@/lib/server/board-invoices";
import { isoDay, stockholmDay, today } from "@/lib/domain/date";
import type { StockSlug } from "@/lib/stock/stocks";

/** The stock the board takes from. One today (lib/stock/stocks.ts, `allowsBoardWithdrawals`). */
export const BOARD_STOCK: StockSlug = "cafe";

/** The price a product costs a board member: what the section paid, pant included. Null where nobody has set it. */
export const boardPriceOf = (product: { costPriceOre: number | null }): number | null =>
  product.costPriceOre !== null && product.costPriceOre > 0 ? product.costPriceOre : null;

export interface BoardProductDto {
  id: string;
  name: string;
  /** For a scan, matched in the browser: a board member cannot read the stock's own lookup. */
  ean?: string;
  priceOre: number;
  /** Whole units the log holds. */
  onHand: number;
}

/** What the board can take: every product with a price, those there are none left of last. */
export async function getBoardProducts(): Promise<BoardProductDto[]> {
  const [products, sums] = await Promise.all([
    prisma.stockProduct.findMany({
      where: { stockId: BOARD_STOCK },
      orderBy: { name: "asc" },
      select: { id: true, name: true, ean: true, costPriceOre: true },
    }),
    prisma.stockEntry.groupBy({
      by: ["productId"],
      where: { product: { stockId: BOARD_STOCK } },
      _sum: { units: true },
    }),
  ]);
  const held = new Map(sums.map((s) => [s.productId, s._sum.units ?? 0]));
  return products
    .flatMap((p) => {
      const priceOre = boardPriceOf(p);
      if (priceOre === null) return [];
      return [
        { id: p.id, name: p.name, ean: p.ean ?? undefined, priceOre, onHand: held.get(p.id) ?? 0 },
      ];
    })
    .sort((a, b) => Number(a.onHand <= 0) - Number(b.onHand <= 0));
}

export interface BoardWithdrawalDto {
  id: string;
  /** The day it was taken. */
  date: string;
  memberId: string;
  memberName: string;
  productName: string;
  qty: number;
  unitPriceOre: number;
  amountOre: number;
  /** Written down by somebody else on the member's behalf. */
  loggedBy: string | null;
  /** On an invoice, so it is locked. */
  invoiced: boolean;
  /** Logged today, so the member may still take it back. */
  fresh: boolean;
}

export async function getBoardWithdrawals(filter: {
  memberId?: string;
  /** Written down by this person, for themselves or on somebody's behalf. */
  loggedById?: string;
  invoiced?: boolean;
  /** Only those logged today. */
  fresh?: true;
  from?: string;
  to?: string;
}): Promise<BoardWithdrawalDto[]> {
  const rows = await prisma.boardWithdrawal.findMany({
    where: {
      memberId: filter.memberId,
      loggedById: filter.loggedById,
      // A day and an hour back, as today can be: which of those are today is settled below.
      createdAt: filter.fresh && { gte: new Date(Date.now() - 25 * 60 * 60_000) },
      invoiceLineId:
        filter.invoiced === undefined ? undefined : filter.invoiced ? { not: null } : null,
      entry: {
        occurredAt: {
          gte: filter.from ? new Date(filter.from) : undefined,
          lte: filter.to ? new Date(filter.to) : undefined,
        },
      },
    },
    // No limit: the invoices are added up from these rows.
    orderBy: [{ entry: { occurredAt: "desc" } }, { createdAt: "desc" }],
    select: {
      id: true,
      qty: true,
      unitPriceOre: true,
      memberId: true,
      loggedById: true,
      invoiceLineId: true,
      createdAt: true,
      member: { select: { name: true } },
      loggedBy: { select: { name: true } },
      entry: { select: { occurredAt: true, product: { select: { name: true } } } },
    },
  });
  const day = today();
  const found = rows.map((w) => ({
    id: w.id,
    date: isoDay(w.entry.occurredAt),
    memberId: w.memberId,
    memberName: w.member.name,
    productName: w.entry.product.name,
    qty: w.qty,
    unitPriceOre: w.unitPriceOre,
    amountOre: w.qty * w.unitPriceOre,
    loggedBy: w.loggedById === w.memberId ? null : w.loggedBy.name,
    invoiced: w.invoiceLineId != null,
    fresh: stockholmDay.format(w.createdAt) === day,
  }));
  return filter.fresh ? found.filter((w) => w.fresh) : found;
}

export interface BoardEventDto {
  id: string;
  kind: "LOGGED" | "REMOVED";
  /** When it was done, ISO. */
  at: string;
  actorName: string;
  /** Done by the tab's own member. */
  own: boolean;
  productName: string;
  qty: number;
  amountOre: number;
  /** The day the goods were taken. */
  takenOn: string;
}

/** Who did what on one member's tab, newest first. */
export async function getBoardEvents(memberId: string): Promise<BoardEventDto[]> {
  const rows = await prisma.boardEvent.findMany({
    where: { memberId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 1000,
    include: { actor: { select: { name: true } } },
  });
  return rows.map((e) => ({
    id: e.id,
    kind: e.kind,
    at: e.createdAt.toISOString(),
    actorName: e.actor.name,
    own: e.actorId === e.memberId,
    productName: e.productName,
    qty: e.qty,
    amountOre: e.qty * e.unitPriceOre,
    takenOn: isoDay(e.takenOn),
  }));
}

export interface BoardMemberDto {
  id: string;
  name: string;
  /** Still holds a tab, through a group or a personal grant. Groups follow Authentik at sign-in, so this can lag. */
  onBoard: boolean;
  uninvoicedOre: number;
  uninvoicedCount: number;
  /** Everything they have been invoiced, all years. */
  invoicedOre: number;
}

/**
 * Everybody with a tab: who holds one now, and anybody with withdrawals that are not invoiced. With `past`, also those
 * who have left and owe nothing but have something in their history.
 */
export async function getBoardMembers({ past = false } = {}): Promise<BoardMemberDto[]> {
  const [roles, open, invoiced] = await Promise.all([
    rolesWith("BOARD_TAB"),
    prisma.boardWithdrawal.findMany({
      where: { invoiceLineId: null },
      select: { memberId: true, qty: true, unitPriceOre: true },
    }),
    prisma.customerInvoice.groupBy({
      by: ["customerId"],
      where: { source: "BOARD_TAB" },
      _sum: { totalOre: true },
    }),
  ]);
  const invoicedOf = new Map(invoiced.map((i) => [i.customerId, i._sum.totalOre ?? 0]));
  const owing = new Map<string, { ore: number; count: number }>();
  for (const w of open) {
    const held = owing.get(w.memberId) ?? { ore: 0, count: 0 };
    held.ore += w.qty * w.unitPriceOre;
    held.count += 1;
    owing.set(w.memberId, held);
  }
  const holding = holdingWhere(roles, "BOARD_TAB");
  const [users, onBoard] = await Promise.all([
    prisma.user.findMany({
      where: {
        OR: [
          { active: true, ...holding },
          { id: { in: [...owing.keys(), ...(past ? invoicedOf.keys() : [])] } },
          ...(past ? [{ boardEvents: { some: {} } }] : []),
        ],
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.user.findMany({ where: { active: true, ...holding }, select: { id: true } }),
  ]);
  const holds = new Set(onBoard.map((u) => u.id));
  return users.map((u) => ({
    id: u.id,
    name: u.name,
    onBoard: holds.has(u.id),
    uninvoicedOre: owing.get(u.id)?.ore ?? 0,
    uninvoicedCount: owing.get(u.id)?.count ?? 0,
    invoicedOre: invoicedOf.get(u.id) ?? 0,
  }));
}

/** Whether somebody has a tab to look at although they hold no board role any more. */
export async function hasWithdrawals(userId: string): Promise<boolean> {
  return (await prisma.boardWithdrawal.count({ where: { memberId: userId }, take: 1 })) > 0;
}

/** A settled tab: one invoice to a member and what was on it. */
export interface ClosedTabDto {
  id: string;
  invoiceDate: string;
  /** Fortnox's number, or null while Fortnox has not confirmed it. */
  documentNumber: string | null;
  totalOre: number;
  /** The Fortnox customer it went to, or is picked by default for sending it again. */
  customerNumber: string | null;
  /** The member, for finding their customer in Fortnox's register. */
  member: { name: string; email: string };
  /** The sales account and cost centre its lines carry, which may be changed before sending it again. */
  account: string;
  costCenterId: string | null;
  lines: BoardInvoiceLineDto[];
}

/** A member's settled tabs, newest first. */
export async function getClosedTabs(memberId: string): Promise<ClosedTabDto[]> {
  const invoices = await prisma.customerInvoice.findMany({
    where: { source: "BOARD_TAB", customerId: memberId },
    orderBy: [{ invoiceDate: "desc" }, { sequence: "desc" }],
    select: {
      id: true,
      invoiceDate: true,
      fortnoxDocumentNumber: true,
      fortnoxCustomerNumber: true,
      customer: { select: { name: true, email: true, fortnoxCustomerNumber: true } },
      totalOre: true,
      lines: {
        orderBy: { sortOrder: "asc" },
        select: {
          description: true,
          qty: true,
          unitPriceOre: true,
          amountOre: true,
          account: true,
          costCenterId: true,
        },
      },
    },
  });
  return invoices.map((i) => ({
    id: i.id,
    invoiceDate: isoDay(i.invoiceDate),
    documentNumber: i.fortnoxDocumentNumber,
    customerNumber: i.fortnoxCustomerNumber ?? i.customer.fortnoxCustomerNumber,
    member: { name: i.customer.name, email: i.customer.email },
    totalOre: i.totalOre,
    account: i.lines[0]?.account ?? "",
    costCenterId: i.lines[0]?.costCenterId ?? null,
    lines: i.lines.map(({ description, qty, unitPriceOre, amountOre }) => ({
      description,
      qty,
      unitPriceOre,
      amountOre,
    })),
  }));
}
