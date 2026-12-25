// Invoice one board member: a customer invoice in Fortnox, as an utkast, written with the bookkeeper's own login, to the
// Fortnox customer picked.

import { NextResponse } from "next/server";
import { fail, gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { InvoiceBoardMember } from "@/lib/api/schemas/board";
import { canBookkeep } from "@/lib/domain/permissions";
import { userToken } from "@/lib/fortnox/export";
import { invoiceBoardMember } from "@/lib/server/board-invoices";
import { getFiscalYear } from "@/lib/server/fiscal-year";

export const maxDuration = 300;

export async function POST(req: Request) {
  const g = await gate(canBookkeep, "auth.bookkeeperExport");
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, InvoiceBoardMember);
  if (!parsed.ok) return parsed.res;

  const year = await getFiscalYear();
  if (!year) return fail(409, "board.noFiscalYear");

  const auth = await userToken(g.actor.id);
  if (!auth.ok) return auth.res;

  const result = await invoiceBoardMember(
    year,
    g.actor.id,
    auth.token,
    parsed.data.memberId,
    parsed.data.customer,
  );
  if ("error" in result) return fail(409, result.error);
  return NextResponse.json(result);
}
