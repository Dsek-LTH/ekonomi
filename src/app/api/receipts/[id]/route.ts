// Serve or delete a receipt's file, proxied from MinIO so every read is authorized here.
// Both handlers ask about the utlägg, not the receipt: whoever may open it may see its
// receipts, and removing one is an edit (lib/api/expense-access.ts, isEditable).
import { prisma } from "@/lib/server/db";
import { deleteObject } from "@/lib/server/storage";
import { fail, gate } from "@/lib/api/guard";
import { canEditExpense, denyExpenseView, holdAsRead } from "@/lib/api/expense-access";
import { commit } from "@/lib/api/stale-write";
import { orRefusal, Refusal } from "@/lib/server/tx";
import { serveStored } from "@/lib/api/serve-stored";
import { isEditable, isQuietDraftEdit, isRecallable } from "@/lib/domain/status";

const withExpense = {
  include: {
    expense: { select: { id: true, submitterId: true, status: true, reference: true } },
  },
} as const;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;

  const receipt = await prisma.receipt.findUnique({ where: { id }, ...withExpense });
  if (!receipt) return fail(404, "receipt.notFound");

  const hidden = await denyExpenseView(g.actor, receipt.expense);
  if (hidden) return fail(404, "receipt.notFound");

  return serveStored(receipt.objectKey, receipt.filename, {
    log: `[receipts] ${receipt.id}`,
    missing: "receipt.fileMissing",
    unavailable: "receipt.storageUnavailable",
  });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;

  const receipt = await prisma.receipt.findUnique({ where: { id }, ...withExpense });
  if (!receipt) return fail(404, "receipt.notFound");

  const hidden = await denyExpenseView(g.actor, receipt.expense);
  if (hidden) return fail(404, "receipt.notFound");
  if (!canEditExpense(g.actor, receipt.expense)) {
    return fail(403, "expense.noReceiptAccess");
  }
  // The upload route's rule: an utlägg out for attest is not the submitter's to change.
  if (!isEditable(receipt.expense.status)) {
    return isRecallable(receipt.expense.status)
      ? fail(409, "expense.editWhilePendingAttest")
      : fail(409, "expense.notChangeableInStatus", {
          values: { status: { key: `common.status.${receipt.expense.status}` } },
        });
  }

  // The row and its file together: the file last, so a refusal has taken neither, and the row stays if the file would not go
  // (a file outliving its row is invisible). Retrying finishes the job, since deleting an absent object counts as success.
  const done = await commit(() =>
    prisma.$transaction(
      async (tx) => {
        await holdAsRead(tx, receipt.expense);
        await tx.receipt.delete({ where: { id } });
        // Quiet before the first submission; see isQuietDraftEdit.
        if (!isQuietDraftEdit(receipt.expense, g.actor.id)) {
          await tx.expenseEvent.create({
            data: {
              expenseId: receipt.expense.id,
              type: "RECEIPT_REMOVED",
              actorId: g.actor.id,
            },
          });
        }
        try {
          await deleteObject(receipt.objectKey);
        } catch (e) {
          console.error(`[receipts] ${receipt.id}: could not delete object, keeping row`, e);
          throw new Refusal(fail(503, "receipt.deleteStorageFailed"));
        }
      },
      { timeout: 30_000 },
    ),
  ).catch(orRefusal<Response>);
  if (done instanceof Response) return done;
  return new Response(null, { status: 204 });
}
