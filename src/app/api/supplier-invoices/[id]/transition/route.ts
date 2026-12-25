// Drive a levfaktura through its lifecycle, shaped like an utlägg's: every action is checked against invoiceCapabilities (who)
// and the status it was decided under (when), and every write restates that status, so simultaneous actors get a 409.
// The unit's fördelning is sent with its attest, and the rows the sender may sign are signed in the same write.
// Only a split onto another unit's cost centre waits in PENDING_APPROVAL.
// The invoice is made by triage (../../route.ts) or by the mail intake (lib/server/invoice-assign.ts). It waits ASSIGNED for this,
// unless triage fördelade it there and then.
// The treasury's kontering is saved whole at Spara (../route.ts PATCH) and marked done here (`book`). Export to Fortnox has its own route.
// What each action does is in ./actions.ts.
import { gate } from "@/lib/api/guard";
import { parseBody } from "@/lib/api/parse";
import { TransitionSupplierInvoice } from "@/lib/api/schemas/supplier-invoice";
import { exportLockRefusal, loadInvoiceFor } from "@/lib/api/supplier-invoice-access";
import { ACTIONS } from "./actions";

// POST /api/supplier-invoices/:id/transition
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;

  const parsed = await parseBody(req, TransitionSupplierInvoice);
  if (!parsed.ok) return parsed.res;

  const access = await loadInvoiceFor(g.actor, id);
  if (!access.ok) return access.res;

  const locked = exportLockRefusal(access.invoice);
  if (locked) return locked;

  return ACTIONS[parsed.data.action]({ ...access, actor: g.actor, body: parsed.data });
}
