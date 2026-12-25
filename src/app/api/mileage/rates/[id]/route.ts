// Remove one mileage rate. Admin only, see the POST route beside this.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { canAccessSettings } from "@/lib/domain/permissions";
import { gate, orNotFound } from "@/lib/api/guard";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate(canAccessSettings, "auth.adminOnly");
  if (!g.ok) return g.res;

  // A trip holds its own öre-per-km, so deleting a rate never touches a claim.
  const deleted = await orNotFound(
    () => prisma.mileageRate.delete({ where: { id } }),
    "mileage.rateNotFound",
  );
  if (deleted instanceof NextResponse) return deleted;

  return new Response(null, { status: 204 });
}
