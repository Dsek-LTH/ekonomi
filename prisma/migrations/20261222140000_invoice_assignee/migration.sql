-- The person triage sends a levfaktura to, to fördela it.
ALTER TABLE "SupplierInvoice" ADD COLUMN "assigneeId" TEXT;

CREATE INDEX "SupplierInvoice_assigneeId_status_idx" ON "SupplierInvoice"("assigneeId", "status");

ALTER TABLE "SupplierInvoice" ADD CONSTRAINT "SupplierInvoice_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
