import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { PatchProfile } from "@/lib/api/schemas/admin";

export async function PATCH(req: Request) {
  const g = await gate();
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, PatchProfile);
  if (!parsed.ok) return parsed.res;
  const user = await prisma.user.update({
    where: { id: g.actor.id },
    data: parsed.data,
    select: { bankClearingNumber: true, bankAccountNumber: true },
  });
  return NextResponse.json(user);
}
