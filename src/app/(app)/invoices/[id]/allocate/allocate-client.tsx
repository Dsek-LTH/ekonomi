"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CardFooterBar } from "@/components/action-bar";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AmountInput } from "@/components/ui/amount-input";
import { DateInput, Field, FieldGroup, Input } from "@/components/ui/field";
import { IconCheck } from "@/components/ui/icons";
import { AllocationEditor, makeRow, type AllocationRow } from "@/components/allocation-editor";
import { ReceiptPanelSource } from "@/components/receipt/receipt-panel";
import { allocationColor, useReceiptRows } from "@/components/receipt/use-receipt-rows";
import { ReceiptRowsList } from "@/components/receipt/receipt-rows-list";
import type { ViewerMark } from "@/components/receipt/receipt-viewer-impl";
import { useMutation } from "@/components/shell/use-mutation";
import { useGoUp } from "@/components/shell/route-history";
import { parseOre, parseSEK, sekToInput, sekToOre } from "@/lib/domain/money";
import type { KonteringRow } from "@/lib/api/schemas/supplier-invoice";
import { attestBlocker, costTotal, isValidRounding } from "@/lib/domain/supplier-invoice";
import { isCompleteDate } from "@/lib/domain/date";
import { cn } from "@/lib/ui/utils";
import { formatSEK } from "@/lib/ui/format";
import { useFormat } from "@/lib/ui/use-format";
import type { CostCenter } from "@/lib/domain/types";
import type { AttestReach } from "@/lib/data/supplier-invoices";
import { LABEL } from "@/components/record-card";
import { useInvoiceTitle } from "../../invoice-bits";
import {
  ReturnedNotice,
  invoiceDocuments,
  useReturnToInbox,
  useTransition,
} from "../../invoice-shared";
import type { WorkspaceData } from "../../load";
import { useScanMarks, type ScanMarks } from "../../scan-marks";

export function InvoiceAllocateClient({
  data,
  defaults,
  fromScan,
}: {
  data: WorkspaceData;
  defaults: AllocateDefaults;
  fromScan: AllocateFromScan;
}) {
  const { invoice, can, reach, costCenters } = data;
  const tAction = useTranslations("invoices.action");
  const tDetail = useTranslations("invoices.detail");
  const title = useInvoiceTitle();
  // Back out of the spent step rather than pushing the record in front of it: Back would land on a fördelning
  // that only redirects to the record again.
  const goUp = useGoUp();
  const docs = useMutation();
  const record = `/invoices/${invoice.id}`;
  const tr = useTransition(invoice.id, () => goUp(record));
  const back = useReturnToInbox(invoice.id, () => goUp("/invoices"));

  const backLabel = can.canMove ? tAction("return") : tAction("decline");
  const scan = useScanMarks(invoice.documents);

  async function uploadDocument(file: File) {
    const form = new FormData();
    form.append("file", file);
    await docs.mutate(`/api/supplier-invoices/${invoice.id}/documents`, {
      body: form,
      key: "upload",
    });
  }

  return (
    <AllocateForm
      title={title(invoice)}
      subtitle={
        [invoice.description && invoice.reference, invoice.resultUnitName]
          .filter(Boolean)
          .join(" - ") || undefined
      }
      back={record}
      documents={invoice.documents}
      panel={(rowMarks) => (
        <ReceiptPanelSource
          documents={invoiceDocuments(invoice, scan).map((d) => ({
            ...d,
            marks: [...(d.marks ?? []), ...rowMarks(d.src)],
          }))}
          onFile={can.canEditDocuments ? (f) => void uploadDocument(f) : undefined}
          uploading={docs.pending === "upload"}
          multiple={can.canEditDocuments}
          uploadCopy={{
            lead: tDetail("upload.lead"),
            leadShort: tDetail("upload.leadShort"),
            action: tDetail("upload.action"),
            addLabel: tDetail("upload.add"),
          }}
          emptyTitle={tDetail("noDocumentTitle")}
          emptyDescription={tDetail("noDocument")}
        />
      )}
      notice={<ReturnedNotice invoice={invoice} />}
      unitName={invoice.resultUnitName}
      initialRows={
        invoice.allocations.length > 0
          ? invoice.allocations.map((a) =>
              makeRow(
                a.costCenterCode,
                sekToInput(a.amount ?? (invoice.allocations.length === 1 ? defaults.amount : null)),
                a.comment ?? "",
              ),
            )
          : [makeRow(invoice.suggestedCostCenter ?? "", sekToInput(defaults.amount))]
      }
      defaults={defaults}
      fromScan={fromScan}
      // Settled by triage when it made the invoice (invoices/new): read here, not asked again.
      settled={
        invoice.amount != null && invoice.dueDate
          ? {
              supplier: invoice.supplierName,
              invoiceNumber: invoice.invoiceNumber,
              invoiceDate: invoice.invoiceDate,
            }
          : null
      }
      scan={scan}
      costCenters={costCenters}
      reach={reach}
      documentCount={invoice.documents.length}
      decline={
        can.canReturnToInbox
          ? { label: backLabel, busy: back.busy, run: () => void back.run(backLabel) }
          : null
      }
      busy={tr.busy}
      pending={tr.pending === "attest"}
      onSubmit={(f) => void tr.run({ action: "attest", ...f })}
    />
  );
}

/** What the form opens on (amount and öresutjämning in kronor). */
export interface AllocateDefaults {
  amount: number | null;
  rounding: number | null;
  dueDate: string;
  description: string;
  invoiceDate: string;
  invoiceNumber: string;
  ourReference: string;
  yourReference: string;
}

/** The fields the form opens on as the scan read them, not as somebody typed them. */
export type AllocateFromScan = Record<
  | "amount"
  | "rounding"
  | "dueDate"
  | "invoiceDate"
  | "invoiceNumber"
  | "ourReference"
  | "yourReference",
  boolean
>;

/** The facts the unit vouches for (lib/api/schemas/supplier-invoice.ts). */
type Facts = Pick<
  AllocateDefaults,
  "invoiceDate" | "invoiceNumber" | "ourReference" | "yourReference"
>;

export interface AllocateSubmission {
  rows: KonteringRow[];
  amount: number; // öre
  rounding: number | null; // öre, signed
  dueDate: string;
  description: string;
  invoiceDate: string | null;
  invoiceNumber: string | null;
  ourReference: string | null;
  yourReference: string | null;
}

export function AllocateForm({
  title,
  subtitle,
  back,
  panel,
  documents,
  notice,
  unitName,
  initialRows,
  defaults,
  fromScan,
  settled = null,
  scan,
  costCenters,
  reach,
  documentCount,
  decline,
  busy,
  pending,
  onSubmit,
}: {
  title: string;
  subtitle?: string;
  back: string;
  /** The document panel, given the marks of the invoice's rows on a document (by its src) once it is split. */
  panel: (rowMarks: (src: string) => ViewerMark[]) => ReactNode;
  /** The invoice's documents, to read their rows from. */
  documents: readonly { id: string; filename: string }[];
  notice?: ReactNode;
  unitName: string | null;
  initialRows: AllocationRow[];
  defaults: AllocateDefaults;
  fromScan: AllocateFromScan;
  /** The facts as triage settled them, shown rather than asked. Null asks for them (an invoice the mail made). */
  settled?: { supplier: string | null; invoiceNumber: string | null; invoiceDate: string } | null;
  /** Where the fields read off the documents are printed, to point at one from the other. */
  scan?: ScanMarks;
  costCenters: CostCenter[];
  reach: AttestReach;
  documentCount: number;
  decline: { label: string; busy: boolean; run: () => void } | null;
  busy: boolean;
  pending: boolean;
  onSubmit: (f: AllocateSubmission) => void;
}) {
  const t = useTranslations("invoices.allocate");
  const tField = useTranslations("invoices.field");
  const tAction = useTranslations("invoices.action");
  const tAttest = useTranslations("invoices.attest");
  const tErr = useTranslations("errors");
  const { date } = useFormat();

  const [totalInput, setTotalInput] = useState(sekToInput(defaults.amount));
  const [dueDate, setDueDate] = useState(defaults.dueDate);
  const [description, setDescription] = useState(defaults.description);
  const [facts, setFacts] = useState<Facts>({
    invoiceDate: defaults.invoiceDate,
    invoiceNumber: defaults.invoiceNumber,
    ourReference: defaults.ourReference,
    yourReference: defaults.yourReference,
  });
  const fact = (key: keyof Facts) => (value: string) => setFacts((f) => ({ ...f, [key]: value }));
  const hint = (key: keyof AllocateFromScan) => (fromScan[key] ? t("fromScan") : undefined);
  const total = totalInput.trim() ? parseSEK(totalInput) : null;
  const totalOre = total == null || !Number.isFinite(total) || total <= 0 ? null : sekToOre(total);

  // Plain text field: a phone's number pad has no minus.
  const [roundingInput, setRoundingInput] = useState(
    defaults.rounding ? sekToInput(defaults.rounding) : "",
  );
  const roundingOre = roundingInput.trim() ? parseOre(roundingInput) : 0;
  const roundingOk = isValidRounding(roundingOre);
  const costOre = totalOre == null ? null : costTotal(totalOre, roundingOk ? roundingOre : 0);

  const [rows, setRowsState] = useState<AllocationRow[]>(initialRows);
  // Stable: the editor syncs a lone row's amount to the total in an effect.
  const setRows = useCallback((next: AllocationRow[]) => setRowsState(next), []);
  const split = rows.length > 1;
  // The invoice's rows, read once it is split: each given to a fördelning row, whose amount becomes their sum
  // (components/receipt/use-receipt-rows.ts).
  const rowFiles = useMemo(
    () => documents.map((d) => ({ src: `/api/supplier-invoice-documents/${d.id}` })),
    [documents],
  );
  const invoiceRows = useReceiptRows({
    files: rowFiles,
    allocations: rows,
    setAllocations: setRows,
    lazy: true,
    kind: "invoice",
  });

  const unitOf = useMemo(
    () => new Map(costCenters.map((c) => [c.code, c.resultUnit ?? null])),
    [costCenters],
  );
  const mayAttest = (code: string) => reach.all || reach.units.includes(unitOf.get(code) ?? "");

  const options = useMemo(() => {
    const own = (c: CostCenter) => (c.resultUnit && c.resultUnit === unitName ? 0 : 1);
    return [...costCenters].sort((a, b) => own(a) - own(b) || a.code.localeCompare(b.code));
  }, [costCenters, unitName]);

  const payload = rows
    .filter((r) => r.costCenterCode)
    .map((r) => ({
      costCenterCode: r.costCenterCode,
      amount: split && r.amount.trim() ? parseOre(r.amount) : null,
      comment: r.comment.trim() || null,
    }));
  const blocker = !description.trim()
    ? "supplierInvoice.noDescription"
    : totalOre == null
      ? "supplierInvoice.noAmount"
      : !roundingOk
        ? "supplierInvoice.badRounding"
        : !dueDate
          ? "supplierInvoice.noDueDate"
          : facts.invoiceDate && !isCompleteDate(facts.invoiceDate)
            ? "supplierInvoice.badInvoiceDate"
            : payload.length !== rows.length
              ? "supplierInvoice.noAllocations"
              : attestBlocker({
                  documentCount,
                  rows: payload.map((p) => ({ amount: p.amount })),
                  invoiceAmount: totalOre,
                  rounding: roundingOre,
                });

  const picked = rows.filter((r) => r.costCenterCode);
  const others = [
    ...new Set(
      picked
        .filter((r) => !mayAttest(r.costCenterCode))
        .map((r) => unitOf.get(r.costCenterCode) ?? r.costCenterCode),
    ),
  ];
  const mineCount = picked.filter((r) => mayAttest(r.costCenterCode)).length;
  const label =
    others.length === 0
      ? tAction("attest")
      : mineCount > 0
        ? tAttest("attestAndSend")
        : tAction("sendForAttest");

  return (
    <PageShell width="content" title={title} subtitle={subtitle} back={back}>
      {panel(invoiceRows.marksFor)}
      {notice}

      <Card>
        <section className="space-y-3 px-inset py-4">
          {settled ? (
            <>
              <Field label={tField("description")} requirement="required">
                <Input
                  value={description}
                  maxLength={200}
                  placeholder={t("descriptionPlaceholder")}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                {(
                  [
                    [tField("supplierName"), settled.supplier],
                    [tField("amount"), totalOre == null ? null : formatSEK(totalOre / 100)],
                    [tField("dueDate"), dueDate ? date(dueDate) : null],
                    [tField("invoiceNumber"), settled.invoiceNumber],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className={LABEL}>{label}</dt>
                    <dd className="truncate tabular-nums">{value || "-"}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_10rem]">
                <Field label={tField("description")} requirement="required">
                  <Input
                    value={description}
                    maxLength={200}
                    placeholder={t("descriptionPlaceholder")}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </Field>
                <div {...scan?.target("dueDate")}>
                  <Field label={tField("dueDate")} hint={hint("dueDate")} requirement="required">
                    <DateInput value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                  </Field>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[12rem_9rem]">
                <div {...scan?.target("amount")}>
                  <Field label={tField("amount")} hint={hint("amount")} requirement="required">
                    <AmountInput
                      width="full"
                      suffix="kr"
                      value={totalInput}
                      onChange={setTotalInput}
                      inputClassName="text-right"
                    />
                  </Field>
                </div>
                <div {...scan?.target("rounding")}>
                  <Field
                    label={tField("rounding")}
                    hint={hint("rounding") ?? t("roundingHint")}
                    requirement="optional"
                  >
                    <Input
                      value={roundingInput}
                      inputMode="text"
                      placeholder="0,00"
                      aria-invalid={!roundingOk || undefined}
                      onChange={(e) => setRoundingInput(e.target.value)}
                      className="text-right tabular-nums"
                    />
                  </Field>
                </div>
              </div>
            </>
          )}
        </section>

        {!settled && (
          <section className="space-y-3 border-t border-divider px-inset py-4">
            <h3 className={LABEL}>{t("factsTitle")}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div {...scan?.target("invoiceNumber")}>
                <Field
                  label={tField("invoiceNumber")}
                  hint={hint("invoiceNumber")}
                  requirement="optional"
                >
                  <Input
                    value={facts.invoiceNumber}
                    maxLength={40}
                    onChange={(e) => fact("invoiceNumber")(e.target.value)}
                  />
                </Field>
              </div>
              <div {...scan?.target("invoiceDate")}>
                <Field
                  label={tField("invoiceDate")}
                  hint={hint("invoiceDate")}
                  requirement="optional"
                >
                  <DateInput
                    value={facts.invoiceDate}
                    onChange={(e) => fact("invoiceDate")(e.target.value)}
                  />
                </Field>
              </div>
              <div {...scan?.target("ourReference")}>
                <Field
                  label={tField("ourReference")}
                  hint={hint("ourReference")}
                  requirement="optional"
                >
                  <Input
                    value={facts.ourReference}
                    maxLength={50}
                    onChange={(e) => fact("ourReference")(e.target.value)}
                  />
                </Field>
              </div>
              <div {...scan?.target("yourReference")}>
                <Field
                  label={tField("yourReference")}
                  hint={hint("yourReference")}
                  requirement="optional"
                >
                  <Input
                    value={facts.yourReference}
                    maxLength={50}
                    onChange={(e) => fact("yourReference")(e.target.value)}
                  />
                </Field>
              </div>
            </div>
          </section>
        )}

        <section className="border-t border-divider px-inset py-4">
          <FieldGroup label={tAttest("distribution")} requirement="required">
            <AllocationEditor
              costCenters={options}
              grossAmount={costOre == null ? 0 : costOre / 100}
              value={rows}
              onChange={setRows}
              colorOf={invoiceRows.split ? allocationColor : undefined}
            />
            {invoiceRows.split && documents.length > 0 && (
              <ReceiptRowsList
                kind="invoice"
                rows={invoiceRows.listed}
                allocations={rows}
                docLabel={(i) => documents[i]?.filename ?? ""}
                reading={invoiceRows.reading}
                failed={invoiceRows.failed}
                hovered={invoiceRows.hovered}
                onHover={invoiceRows.setHovered}
                onAssign={invoiceRows.assign}
              />
            )}
          </FieldGroup>
        </section>

        {others.length > 0 && (
          <section className="border-t border-divider px-inset py-4">
            <h3 className={cn(LABEL, "mb-2")}>{tAttest("signersTitle")}</h3>
            <ul className="space-y-1 text-sm">
              {mineCount > 0 && <li>{tAttest("signerYou")}</li>}
              {others.map((unit) => (
                <li key={unit} className="text-muted">
                  {tAttest("signerAsked", { unit })}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">{tAttest("signersHint")}</p>
          </section>
        )}

        <CardFooterBar>
          {decline ? (
            <Button variant="ghost" disabled={busy || decline.busy} onClick={decline.run}>
              {decline.label}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-3">
            {blocker && <span className="text-xs text-muted">{tErr(blocker)}</span>}
            <Button
              disabled={Boolean(blocker) || busy}
              loading={pending}
              onClick={() =>
                onSubmit({
                  rows: payload,
                  amount: totalOre!,
                  rounding: roundingOre || null,
                  dueDate,
                  description: description.trim(),
                  invoiceDate: facts.invoiceDate || null,
                  invoiceNumber: facts.invoiceNumber.trim() || null,
                  ourReference: facts.ourReference.trim() || null,
                  yourReference: facts.yourReference.trim() || null,
                })
              }
            >
              {others.length === 0 && <IconCheck className="size-4" />}
              {label}
            </Button>
          </div>
        </CardFooterBar>
      </Card>
    </PageShell>
  );
}
