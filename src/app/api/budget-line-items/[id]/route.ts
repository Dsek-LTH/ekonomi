import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { orNotFound } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { PatchLineItem } from "@/lib/api/schemas/budget";
import { allowBudgetWrite } from "@/lib/budget/access";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await allowBudgetWrite({ lineItem: id });
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, PatchLineItem);
  if (!parsed.ok) return parsed.res;

  // The id existed when `allowBudgetWrite` walked it up; this covers it being gone since.
  const item = await orNotFound(() =>
    prisma.budgetLineItem.update({ where: { id }, data: parsed.data }),
  );
  if (item instanceof NextResponse) return item;
  return NextResponse.json(item);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await allowBudgetWrite({ lineItem: id });
  if (!g.ok) return g.res;
  const deleted = await orNotFound(() => prisma.budgetLineItem.delete({ where: { id } }));
  if (deleted instanceof NextResponse) return deleted;
  return new Response(null, { status: 204 });
}
