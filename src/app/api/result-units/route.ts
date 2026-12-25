// Create a result unit (admin only). Which cost centres belong to it is decided
// by its prefixes, see app/api/result-units/[id]/prefixes.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { canAccessSettings } from "@/lib/domain/permissions";
import { fail, gate, orTaken } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { ResultUnitBody } from "@/lib/api/schemas/admin";

export async function POST(req: Request) {
  const g = await gate(canAccessSettings, "auth.adminOnly");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, ResultUnitBody);
  if (!parsed.ok) return parsed.res;
  const { name } = parsed.data;

  const resultUnit = await orTaken(
    () => prisma.resultUnit.create({ data: { name } }),
    () => fail(409, "resultUnit.exists", { values: { name } }),
  );
  if (resultUnit instanceof NextResponse) return resultUnit;
  return NextResponse.json(resultUnit, { status: 201 });
}
