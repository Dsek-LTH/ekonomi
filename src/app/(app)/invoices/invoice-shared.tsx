"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Notice } from "@/components/ui/notice";
import { useMutation } from "@/components/shell/use-mutation";
import type { InvoiceCapabilities } from "@/lib/domain/supplier-invoice";
import { useFormat } from "@/lib/ui/use-format";
import { cn } from "@/lib/ui/utils";
import type { AllocationRow } from "@/components/allocation-editor";
import { parseOre } from "@/lib/domain/money";
import { giroMismatch } from "@/lib/domain/payment-ref";
import type { TransitionSupplierInvoice } from "@/lib/api/schemas/supplier-invoice";
import type {
  AccountRecord,
  CostCenter,
  ProjectRecord,
  SupplierInvoiceStatus,
} from "@/lib/domain/types";
import type { AttestReach, SupplierInvoiceView } from "@/lib/data/supplier-invoices";
import { PersonName } from "@/components/ui/avatar";
import { LABEL } from "@/components/record-card";
import { underlagCaption } from "@/lib/expense/document-url";
import type { ScanMarks } from "./scan-marks";

export const invoiceDocuments = (invoice: SupplierInvoiceView, scan?: ScanMarks) =>
  invoice.documents.map((d) => ({
    src: `/api/supplier-invoice-documents/${d.id}`,
    mimeType: d.mimeType,
    filename: d.filename,
    label: invoice.documents.length > 1 ? d.filename : undefined,
    marks: scan?.marksFor(d.where),
  }));

/**
 * The attest page, then the invoice's own files, in the order they are stapled for Fortnox. Not on the fördelning.
 * `live` is the attest page drawn in the browser while the treasurer konterar: it stands in for the server's PDF once
 * ready, and the server's URL then stops following every save, which would only fetch and redraw a page nobody sees.
 */
export function useInvoicePanelDocuments(
  invoice: SupplierInvoiceView,
  live?: { svg: string | null },
  scan?: ScanMarks,
) {
  const t = useTranslations("receipt");
  if (invoice.documents.length === 0) return [];
  // New URL whenever the page may have changed, so the panel redraws.
  const version = [
    invoice.status,
    live ? "" : invoice.updatedAt,
    ...invoice.allocations.map((a) => a.approvedByName ?? ""),
  ].join();
  return [
    {
      src: `/api/supplier-invoices/${invoice.id}/cover?v=${encodeURIComponent(version)}`,
      mimeType: "application/pdf",
      label: t("invoiceCoverLabel"),
      ...(live?.svg && { svg: live.svg }),
    },
    ...invoice.documents.map((d, i) => ({
      src: `/api/supplier-invoice-documents/${d.id}`,
      mimeType: d.mimeType,
      filename: d.filename,
      label: underlagCaption(t("invoiceLabel"), i, invoice.documents.length, d.filename),
      marks: scan?.marksFor(d.where),
    })),
  ];
}

/** Adding a document to the invoice from the panel: the props ReceiptPanelSource takes for it, on the record and the fördelning. */
export function useInvoiceUpload(invoice: SupplierInvoiceView, can: InvoiceCapabilities) {
  const t = useTranslations("invoices.detail");
  const docs = useMutation();

  async function uploadDocument(file: File) {
    const form = new FormData();
    form.append("file", file);
    await docs.mutate(`/api/supplier-invoices/${invoice.id}/documents`, {
      body: form,
      key: "upload",
    });
  }

  return {
    onFile: can.canEditDocuments ? (f: File) => void uploadDocument(f) : undefined,
    uploading: docs.pending === "upload",
    multiple: can.canEditDocuments,
    uploadCopy: {
      lead: t("upload.lead"),
      leadShort: t("upload.leadShort"),
      action: t("upload.action"),
      addLabel: t("upload.add"),
    },
    emptyTitle: t("noDocumentTitle"),
    emptyDescription: t("noDocument"),
  };
}

export interface WorkspaceProps {
  invoice: SupplierInvoiceView;
  can: InvoiceCapabilities;
  reach: AttestReach;
  costCenters: CostCenter[];
  accounts: AccountRecord[];
  projects: ProjectRecord[];
  /** Who it can be sent on to. */
  people: { id: string; name: string; units: string[] }[];
  onDone?: (status: SupplierInvoiceStatus) => void;
}

export function ReturnedNotice({ invoice }: { invoice: SupplierInvoiceView }) {
  const t = useTranslations("invoices.detail");
  if (invoice.status !== "CHANGES_REQUESTED") return null;
  const last = [...invoice.events].reverse().find((e) => e.type === "CHANGES_REQUESTED");
  if (!last?.comment) return null;
  return (
    <Notice tone="warning">
      <p className="font-medium">{t("returnedTitle", { name: last.actor ?? "-" })}</p>
      <p>{last.comment}</p>
    </Notice>
  );
}

export function useTransition(invoiceId: string, onDone?: WorkspaceProps["onDone"]) {
  const tAction = useTranslations("invoices.action");
  const m = useMutation();
  async function run(body: TransitionSupplierInvoice): Promise<boolean> {
    const res = await m.mutate<{ status: SupplierInvoiceStatus }>(
      `/api/supplier-invoices/${invoiceId}/transition`,
      { body, key: body.action, success: tAction(`done.${body.action}`), refresh: !onDone },
    );
    if (res && onDone) onDone(res.status);
    return res !== null;
  }
  return { ...m, run };
}

/** Send the invoice on to another person, on the record and on the fördelning. `onDone` leaves it: it is theirs now. */
export function ForwardSection({
  invoice,
  people,
  onDone,
}: {
  invoice: SupplierInvoiceView;
  people: WorkspaceProps["people"];
  onDone: () => void;
}) {
  const t = useTranslations("invoices.record");
  const [person, setPerson] = useState("");
  const tr = useTransition(invoice.id, onDone);
  return (
    <section className="border-t border-divider px-inset py-4 first:border-t-0">
      <h3 className={cn(LABEL, "mb-2")}>{t("forward")}</h3>
      <div className="flex max-w-md items-center gap-2">
        <Combobox
          className="flex-1"
          options={people
            .filter((p) => p.id !== invoice.assigneeId)
            .map((p) => ({
              value: p.id,
              label: p.units.length ? `${p.name} - ${p.units.join(", ")}` : p.name,
              short: p.name,
            }))}
          value={person}
          onChange={setPerson}
          placeholder={t("forwardTo")}
          searchPlaceholder={t("searchPerson")}
          aria-label={t("forwardTo")}
        />
        <Button
          variant="secondary"
          disabled={!person || tr.busy}
          loading={tr.busy}
          onClick={() => void tr.run({ action: "assign", assigneeId: person })}
        >
          {t("forwardSend")}
        </Button>
      </div>
    </section>
  );
}

/** The fördelning as it is sent, and who signs what. `label` is what the button does with it. */
export function useAttestRows(
  rows: readonly AllocationRow[],
  costCenters: readonly CostCenter[],
  reach: AttestReach,
) {
  const tAction = useTranslations("invoices.action");
  const tAttest = useTranslations("invoices.attest");
  const unitOf = useMemo(
    () => new Map(costCenters.map((c) => [c.code, c.resultUnit ?? null])),
    [costCenters],
  );
  const mayAttest = (code: string) => reach.all || reach.units.includes(unitOf.get(code) ?? "");
  const picked = rows.filter((r) => r.costCenterCode);
  /** The other units asked to sign. */
  const others = [
    ...new Set(
      picked
        .filter((r) => !mayAttest(r.costCenterCode))
        .map((r) => unitOf.get(r.costCenterCode) ?? r.costCenterCode),
    ),
  ];
  const signsAny = picked.some((r) => mayAttest(r.costCenterCode));
  const payload = picked.map((r) => ({
    costCenterCode: r.costCenterCode,
    amount: rows.length > 1 && r.amount.trim() ? parseOre(r.amount) : null,
    comment: r.comment.trim() || null,
  }));
  const label =
    others.length === 0
      ? tAction("attest")
      : signsAny
        ? tAttest("attestAndSend")
        : tAction("sendForAttest");
  return { payload, others, signsAny, label };
}

type Giros = { bankgiro: string | null; plusgiro: string | null };

/** What to say when the invoice asks to be paid somewhere Fortnox's register does not know (invoice fraud), or null. */
export function useGiroWarning() {
  const t = useTranslations("invoices.workspace");
  const tField = useTranslations("invoices.field");
  return (invoice: Giros, register: Giros | null | undefined): string | null => {
    const mismatch = register ? giroMismatch(invoice, register) : null;
    return (
      mismatch &&
      t("giroWarning", {
        field: tField(mismatch.field).toLowerCase(),
        invoice: mismatch.invoice,
        register: mismatch.register ?? t("giroNone"),
      })
    );
  };
}

const EVENT_TONE: Partial<Record<SupplierInvoiceView["events"][number]["type"], string>> = {
  APPROVED: "text-blue",
  COST_CENTER_APPROVED: "text-blue",
  EXPORTED: "text-success",
  CHANGES_REQUESTED: "text-danger",
};

export function Timeline({ invoice }: { invoice: SupplierInvoiceView }) {
  const t = useTranslations("invoices.detail");
  const tEvent = useTranslations("invoices.event");
  const { dateTime } = useFormat();
  return (
    <section className="rounded-b-panel border-t border-border bg-surface px-inset py-4">
      <h3 className={cn(LABEL, "mb-2")}>{t("history")}</h3>
      <ol className="space-y-1.5 text-xs">
        {invoice.events.map((e) => (
          <li key={e.id} className="grid grid-cols-1 gap-x-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <span className="tabular-nums text-muted">{dateTime(e.date)}</span>
            <span className="min-w-0">
              <span className={cn("font-medium", EVENT_TONE[e.type])}>
                {tEvent(e.type, { unit: e.toUnit ?? "-" })}
              </span>
              {e.actor && (
                <span className="text-muted">
                  {" - "}
                  <PersonName userId={e.actorId} name={e.actor} />
                </span>
              )}
              {e.auto && (
                <span className="mt-0.5 block text-muted">
                  {tEvent(`auto.${e.auto.rule}`, { match: e.auto.match })}
                </span>
              )}
              {e.comment && <span className="mt-0.5 block text-muted">{e.comment}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
