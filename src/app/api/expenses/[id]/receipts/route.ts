// Receipt upload (proxy model): browser -> this route -> MinIO. MinIO is never exposed to the browser.
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { deleteObjectBestEffort, putObject } from "@/lib/server/storage";
import { receiptKey } from "@/lib/storage-keys";
import { readDocumentUpload } from "@/lib/server/document-upload";
import { isEditable, isQuietDraftEdit, isRecallable } from "@/lib/domain/status";
import { StaleWrite } from "@/lib/api/stale-write";
import { fail, gate } from "@/lib/api/guard";
import { canEditExpense, denyExpenseView, holdAsRead } from "@/lib/api/expense-access";

// POST /api/expenses/:id/receipts: multipart form-data, field "file".
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id: expenseId } = await ctx.params;
  const g = await gate();
  if (!g.ok) return g.res;

  const expense = await prisma.expense.findUnique({ where: { id: expenseId } });
  if (!expense) return fail(404, "expense.notFound");

  // Adding a receipt follows the edit rule: the submitter (or an admin), while the utlägg is still editable.
  const hidden = await denyExpenseView(g.actor, expense);
  if (hidden) return hidden;
  if (!canEditExpense(g.actor, expense)) {
    return fail(403, "expense.noReceiptAccess");
  }
  if (!isEditable(expense.status)) {
    // Same rule as the PATCH beside it: the underlag must not be swapped under an attester who is reading it.
    return isRecallable(expense.status)
      ? fail(409, "expense.editWhilePendingAttest")
      : fail(409, "expense.notChangeableInStatus", {
          values: { status: { key: `common.status.${expense.status}` } },
        });
  }

  const read = await readDocumentUpload(req);
  if (!read.ok) return read.res;
  const { body, filename, mimeType, byteSize } = read.doc;

  const uploaderId = g.actor.id;
  const receiptId = randomUUID();
  const objectKey = receiptKey(expense.id, receiptId, filename);

  // Store bytes first, the row only if that succeeds. Both are inside the try: whatever reached the bucket is removed if the row never lands.
  try {
    await putObject(objectKey, body, mimeType);

    const receipt = await prisma.$transaction(async (tx) => {
      await holdAsRead(tx, expense);
      const last = await tx.receipt.aggregate({
        where: { expenseId: expense.id },
        _max: { position: true },
      });
      const created = await tx.receipt.create({
        data: {
          id: receiptId,
          position: (last._max.position ?? -1) + 1,
          expenseId: expense.id,
          objectKey,
          filename,
          mimeType,
          byteSize,
          uploadedById: uploaderId,
        },
      });
      // Quiet before the first submission; see isQuietDraftEdit.
      if (!isQuietDraftEdit(expense, uploaderId)) {
        await tx.expenseEvent.create({
          data: {
            expenseId: expense.id,
            type: "RECEIPT_UPLOADED",
            actorId: uploaderId,
          },
        });
      }
      return created;
    });
    return NextResponse.json(receipt, { status: 201 });
  } catch (err) {
    // Roll back whatever reached the bucket. Deleting a key never written is a no-op.
    await deleteObjectBestEffort(objectKey);
    if (err instanceof StaleWrite) return fail(409, err.code);
    throw err;
  }
}
