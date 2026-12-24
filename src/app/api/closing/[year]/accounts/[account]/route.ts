import { prisma } from "@/lib/server/db";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { ReconcileAccountBody } from "@/lib/api/schemas/closing";
import { sekToOre } from "@/lib/domain/money";
import { canBookkeep } from "@/lib/domain/permissions";

type Ctx = { params: Promise<{ year: string; account: string }> };

async function resolve(ctx: Ctx) {
  const { year, account } = await ctx.params;
  const financialYear = Number(year);
  if (!Number.isInteger(financialYear) || !/^\d{4}$/.test(account)) return null;
  const balance = await prisma.ledgerAccountBalance.findUnique({
    where: {
      financialYear_account_costCenterCode: { financialYear, account, costCenterCode: "" },
    },
    select: { closing: true },
  });
  return balance ? { key: { financialYear, account }, closing: balance.closing } : null;
}

export async function PUT(req: Request, ctx: Ctx) {
  const g = await gate(canBookkeep);
  if (!g.ok) return g.res;
  const parsed = await parseBody(req, ReconcileAccountBody);
  if (!parsed.ok) return parsed.res;

  const found = await resolve(ctx);
  if (!found) return fail(404, "closing.accountNotFound");
  const { key, closing } = found;
  // A sync landed between the page and the press: the balance on screen is not the one being marked.
  if (sekToOre(parsed.data.balance) !== closing) return fail(409, "closing.balanceChanged");

  const mark = {
    reconciledById: g.actor.id,
    note: parsed.data.note,
    balanceOre: closing,
  };
  await prisma.accountReconciliation.upsert({
    where: { financialYear_account: key },
    create: { ...key, ...mark },
    update: { reconciledAt: new Date(), ...mark },
  });
  return new Response(null, { status: 204 });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const g = await gate(canBookkeep);
  if (!g.ok) return g.res;

  const found = await resolve(ctx);
  if (!found) return fail(404, "closing.accountNotFound");

  await prisma.accountReconciliation.deleteMany({ where: found.key });
  return new Response(null, { status: 204 });
}
