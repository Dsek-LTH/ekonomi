// Create a section card manually (admin only), e.g. to assign a holder before the first import.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { canAccessSettings } from "@/lib/domain/permissions";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { CreateCard } from "@/lib/api/schemas/admin";

// POST /api/cards: body: { last4: string }
export async function POST(req: Request) {
  const g = await gate(canAccessSettings, "auth.adminOnly");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, CreateCard);
  if (!parsed.ok) return parsed.res;
  const { last4 } = parsed.data;

  const existing = await prisma.card.findUnique({ where: { last4 } });
  if (existing) return fail(409, "card.exists", { values: { last4 } });

  const card = await prisma.card.create({ data: { last4 } });
  return NextResponse.json({ id: card.id }, { status: 201 });
}
