import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { fail } from "@/lib/api/guard";
import { isCollision } from "@/lib/server/unique";
import { parseBody } from "@/lib/api/parse";
import { PatchVariable } from "@/lib/api/schemas/budget";
import { allowBudgetWrite } from "@/lib/budget/access";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await allowBudgetWrite({ variable: id });
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, PatchVariable);
  if (!parsed.ok) return parsed.res;
  try {
    const variable = await prisma.budgetVariable.update({ where: { id }, data: parsed.data });
    return NextResponse.json(variable);
  } catch (e) {
    if (isCollision(e)) return fail(409, "budget.variableExists");
    throw e;
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await allowBudgetWrite({ variable: id });
  if (!g.ok) return g.res;
  await prisma.budgetVariable.delete({ where: { id } });
  return new Response(null, { status: 204 });
}
