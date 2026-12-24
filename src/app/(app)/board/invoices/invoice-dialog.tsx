"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { useMutation } from "@/components/shell/use-mutation";
import { Button } from "@/components/ui/button";
import { Modal, ModalFooter, ModalHeader } from "@/components/ui/modal";
import type { BoardInvoicePreview, BoardInvoiceRunResult } from "@/lib/server/board-invoices";

import { CustomerPicker, guessCustomer, useFortnoxCustomers } from "../customer-picker";
import { kr } from "../tab-view";
import { IconInvoice, IconX } from "@/components/ui/icons";

/** What one person will be invoiced, before it is made, and the Fortnox customer it goes to. Then what was made. */
export function InvoiceDialog({
  year,
  member,
  onClose,
}: {
  year: string;
  member: BoardInvoicePreview;
  onClose: () => void;
}) {
  const t = useTranslations("board");
  const { pending, mutate } = useMutation();
  const [result, setResult] = useState<BoardInvoiceRunResult | null>(null);
  const [failed, setFailed] = useState<BoardInvoiceRunResult["failed"][number] | null>(null);
  const customers = useFortnoxCustomers();
  const [picked, setPicked] = useState<string | null>(null);
  const customer = picked ?? guessCustomer(customers.list, { ...member, name: member.memberName });
  const title = t("invoice.title", { name: member.memberName, year });
  const unsent = member.invoices.filter((i) => !i.documentNumber);

  async function run() {
    const done = await mutate<BoardInvoiceRunResult>("/api/board/invoices", {
      body: {
        memberId: member.memberId,
        customer,
      },
      error: t("invoice.failed"),
    });
    if (!done) return;
    const failure = done.failed[0] ?? null;
    setFailed(failure);
    // After a failure the form stays, so another customer can be picked and the button pressed again.
    if (!failure) setResult(done);
  }

  return (
    <Modal label={title} onClose={onClose} className="max-w-lg">
      <ModalHeader title={title} subtitle={t("invoice.hint")} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-inset py-4">
        {result ? (
          <div className="space-y-3 text-sm">
            {result.sent.length > 0 && (
              <div>
                <p className="font-medium">{t("invoice.sent", { count: result.sent.length })}</p>
                <ul className="mt-1 text-muted">
                  {result.sent.map((s) => (
                    <li key={s.documentNumber}>
                      {s.memberName}: {s.documentNumber}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <>
            {failed && (
              <p role="alert" className="text-sm text-warning">
                {t(failed.released ? "invoice.refused" : "invoice.uncertain", {
                  error: failed.error,
                })}
              </p>
            )}
            <CustomerPicker
              customers={customers}
              value={customer}
              onChange={setPicked}
              memberName={member.memberName}
            />
            <ul className="space-y-1 text-sm">
              {member.lines.map((l) => (
                <li
                  key={`${l.description}|${l.unitPriceOre}`}
                  className="flex justify-between gap-3 tabular-nums"
                >
                  <span className="text-muted">
                    {l.qty} x {l.description} ({kr(l.unitPriceOre)})
                  </span>
                  <span>{kr(l.amountOre)}</span>
                </li>
              ))}
              {unsent.map((i) => (
                <li key={i.id} className="text-warning">
                  {t("invoice.unsent", { amount: kr(i.totalOre) })}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <ModalFooter>
        {!result && <span className="text-sm font-medium tabular-nums">{kr(member.totalOre)}</span>}
        <div className="ml-auto flex items-center gap-2">
          <Button
            iconOnly={result ? t("invoice.close") : t("cancel")}
            variant="secondary"
            onClick={onClose}
          >
            <IconX className="size-4" />
          </Button>
          {!result && (
            <Button onClick={run} disabled={!customer} loading={pending !== null}>
              <IconInvoice className="size-4" />
              {t("invoice.run")}
            </Button>
          )}
        </div>
      </ModalFooter>
    </Modal>
  );
}
