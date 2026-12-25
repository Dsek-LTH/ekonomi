// Remove one mileage rate. Admin only, see the POST route beside this.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { canAccessSettings } from "@/lib/domain/permissions";
import { fail, gate } from "@/lib/api/guard";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate(canAccessSettings, "auth.adminOnly");
  if (!g.ok) return g.res;

  const existing = await prisma.mileageRate.findUnique({ where: { id } });
  if (!existing) return fail(404, "mileage.rateNotFound");

  // A trip holds its own öre-per-km, so deleting a rate never touches a claim.
  await prisma.mileageRate.delete({ where: { id } });
  return NextResponse.json({ id });
}
