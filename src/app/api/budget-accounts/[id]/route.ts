import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { allowBudgetWrite, denyDeletingAdjusted } from "@/lib/budget/access";
import { resolveBudgetAccount } from "@/lib/budget/account-validation";
import { fail, orTaken } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { PatchAccount } from "@/lib/api/schemas/budget";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await allowBudgetWrite({ account: id });
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, PatchAccount);
  if (!parsed.ok) return parsed.res;
  const body = parsed.data;
  const data: Record<string, unknown> = {};
  // A new code must be in the chart, which also supplies the name the client shows.
  if (body.accountCode !== undefined) {
    const check = await resolveBudgetAccount(body.accountCode);
    if (!check.ok) return fail(422, check.error, { values: check.values });
    data.accountCode = check.code;
  }
  const updated = await orTaken(
    () =>
      prisma.budgetAccount.update({
        where: { id },
        data,
        include: { account: { select: { name: true } } },
      }),
    () => fail(409, "budget.accountExists"),
  );
  if (updated instanceof NextResponse) return updated;
  const { account: chart, ...account } = updated;
  return NextResponse.json({ ...account, accountName: chart.name });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await allowBudgetWrite({ account: id });
  if (!g.ok) return g.res;
  const adjusted = await denyDeletingAdjusted({ account: id });
  if (adjusted) return adjusted;
  await prisma.budgetAccount.delete({ where: { id } });
  return new Response(null, { status: 204 });
}
