// Giving a document from the Inkorg to a unit, which makes the levfaktura, when the mail intake finds the forwarder's
// note settles the unit (lib/server/inbound-mail.ts). Triage makes invoices on their own page (api/supplier-invoices).
// The invoice starts ASSIGNED, waiting for the unit to fördela it, with its history from when the document arrived.
import "server-only";

import type { TxClient } from "@/lib/server/tx";
import { notify } from "@/lib/server/notify";
import { invoiceNotice } from "@/lib/email/content";
import { cleanSubject } from "@/lib/domain/inbound-mail";
import { claimInvoiceReference } from "@/lib/server/expense-reference";
import { applied } from "@/lib/api/stale-write";
import { unitOwnersOf } from "@/lib/api/supplier-invoice-access";

interface MailedDocument {
  id: string;
  mail: { id: string; receivedAt: Date; subject: string | null };
}

/**
 * Make the invoice for `doc`, given to `unit`, and mail the unit's owners. Must run inside the transaction that
 * takes the reference, wrapped in `withReferenceRetry`. A document no longer in the Inkorg throws StaleWrite.
 */
export async function assignDocument(
  tx: TxClient,
  {
    doc,
    unit,
    sender,
    note,
  }: {
    doc: MailedDocument;
    unit: { id: string; name: string };
    /** Whose mail it came in: a member, or an address nobody here has. A member knows already and is not mailed. */
    sender: { id: string | null; name: string };
    /** What they wrote when forwarding it, shown in the mail to the unit. */
    note: string | null;
  },
): Promise<{ id: string }> {
  const now = new Date();

  const invoice = await tx.supplierInvoice.create({
    data: {
      reference: await claimInvoiceReference(tx),
      status: "ASSIGNED",
      source: "EMAIL",
      receivedById: sender.id,
      inboundMailId: doc.mail.id,
      resultUnitId: unit.id,
      assignedAt: now,
      events: {
        create: [
          { type: "RECEIVED", actorId: sender.id, createdAt: doc.mail.receivedAt },
          { type: "ASSIGNED", diff: { from: null, to: unit.name } },
        ],
      },
    },
    select: {
      id: true,
      reference: true,
      amount: true,
      dueDate: true,
    },
  });
  // Still in the Inkorg is part of the condition: given or deleted a moment ago, it is not this request's to give.
  applied(
    await tx.supplierInvoiceDocument.updateMany({
      where: { id: doc.id, invoiceId: null },
      data: { invoiceId: invoice.id, position: 0, returnedFrom: null, returnNote: null },
    }),
    "supplierInvoice.changedMeanwhile",
  );

  const owners = await unitOwnersOf(unit.name);
  await notify(
    tx,
    "SUPPLIER_INVOICE_ASSIGNED",
    owners,
    invoiceNotice(
      "assigned",
      // Named in the mail by what the forwarded mail was about, since nobody has said what it is for yet.
      { ...invoice, description: cleanSubject(doc.mail.subject) ?? null },
      { actor: sender.name, unit: unit.name },
      note ? { author: sender.name, text: note } : undefined,
    ),
    { exclude: [sender.id] },
  );
  return { id: invoice.id };
}
