"use client";

import { useMemo, useState } from "react";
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
import { useGoUp } from "@/components/shell/route-history";
import { oreToSEK, parseSEK, sekToInput, sekToOre } from "@/lib/domain/money";
import { attestBlocker, costTotal, parseRounding } from "@/lib/domain/supplier-invoice";
import { isCompleteDate } from "@/lib/domain/date";
import { cn } from "@/lib/ui/utils";
import { formatSEK } from "@/lib/ui/format";
import { useFormat } from "@/lib/ui/use-format";
import type { CostCenter } from "@/lib/domain/types";
import { LABEL } from "@/components/record-card";
import { useInvoiceTitle } from "../../invoice-bits";
import {
  ForwardSection,
  ReturnedNotice,
  invoiceDocuments,
  useAttestRows,
  useInvoiceUpload,
  useTransition,
} from "../../invoice-shared";
import type { WorkspaceData } from "../../load";
import { useScanMarks } from "../../scan-marks";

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

export function InvoiceAllocateClient({
  data,
  defaults,
  fromScan,
}: {
  data: WorkspaceData;
  defaults: AllocateDefaults;
  fromScan: AllocateFromScan;
}) {
  const { invoice, can, reach, costCenters, people } = data;
  const { documents, resultUnitName: unitName } = invoice;
  const t = useTranslations("invoices.allocate");
  const tField = useTranslations("invoices.field");
  const tRecord = useTranslations("invoices.record");
  const tAttest = useTranslations("invoices.attest");
  const tErr = useTranslations("errors");
  const { date } = useFormat();
  const title = useInvoiceTitle();
  // Back out of the spent step rather than pushing the record in front of it: Back would land on a fördelning
  // that only redirects to the record again.
  const goUp = useGoUp();
  const upload = useInvoiceUpload(invoice, can);
  const record = `/invoices/${invoice.id}`;
  const tr = useTransition(invoice.id, () => goUp(record));
  const [forwarding, setForwarding] = useState(false);
  // Where the fields read off the documents are printed, to point at one from the other.
  const scan = useScanMarks(documents);
  // Settled by triage when it made the invoice (invoices/new): read here, not asked again.
  const settled = invoice.amount != null && Boolean(invoice.dueDate);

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
  const totalOre = total == null || total <= 0 ? null : sekToOre(total);

  // Plain text field: a phone's number pad has no minus.
  const [roundingInput, setRoundingInput] = useState(
    defaults.rounding ? sekToInput(defaults.rounding) : "",
  );
  const rounding = parseRounding(roundingInput);
  const roundingOk = rounding !== undefined;
  const costOre = totalOre == null ? null : costTotal(totalOre, rounding);

  const [rows, setRows] = useState<AllocationRow[]>(() =>
    invoice.allocations.length > 0
      ? invoice.allocations.map((a) =>
          makeRow(
            a.costCenterCode,
            sekToInput(a.amount ?? (invoice.allocations.length === 1 ? defaults.amount : null)),
            a.comment ?? "",
          ),
        )
      : [makeRow(invoice.suggestedCostCenter ?? "", sekToInput(defaults.amount))],
  );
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

  const { payload, others, signsAny, label } = useAttestRows(rows, costCenters, reach);

  const options = useMemo(() => {
    const own = (c: CostCenter) => (c.resultUnit && c.resultUnit === unitName ? 0 : 1);
    return [...costCenters].sort((a, b) => own(a) - own(b) || a.code.localeCompare(b.code));
  }, [costCenters, unitName]);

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
                  documentCount: documents.length,
                  rows: payload,
                  invoiceAmount: totalOre,
                  rounding,
                });

  return (
    <PageShell
      width="content"
      title={title(invoice)}
      subtitle={
        [invoice.description && invoice.reference, unitName].filter(Boolean).join(" - ") ||
        undefined
      }
      back={record}
    >
      <ReceiptPanelSource
        documents={invoiceDocuments(invoice, scan).map((d) => ({
          ...d,
          marks: [...(d.marks ?? []), ...invoiceRows.marksFor(d.src)],
        }))}
        {...upload}
      />
      <ReturnedNotice invoice={invoice} />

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
                    [tField("supplierName"), invoice.supplierName],
                    [tField("amount"), totalOre == null ? null : formatSEK(oreToSEK(totalOre))],
                    [tField("dueDate"), dueDate ? date(dueDate) : null],
                    [tField("invoiceNumber"), invoice.invoiceNumber],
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
                <div {...scan.target("dueDate")}>
                  <Field label={tField("dueDate")} hint={hint("dueDate")} requirement="required">
                    <DateInput value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                  </Field>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[12rem_9rem]">
                <div {...scan.target("amount")}>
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
                <div {...scan.target("rounding")}>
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
              <div {...scan.target("invoiceNumber")}>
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
              <div {...scan.target("invoiceDate")}>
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
              <div {...scan.target("ourReference")}>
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
              <div {...scan.target("yourReference")}>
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
              grossAmount={costOre == null ? 0 : oreToSEK(costOre)}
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
                onRate={invoiceRows.setRate}
              />
            )}
          </FieldGroup>
        </section>

        {others.length > 0 && (
          <section className="border-t border-divider px-inset py-4">
            <h3 className={cn(LABEL, "mb-2")}>{tAttest("signersTitle")}</h3>
            <ul className="space-y-1 text-sm">
              {signsAny && <li>{tAttest("signerYou")}</li>}
              {others.map((unit) => (
                <li key={unit} className="text-muted">
                  {tAttest("signerAsked", { unit })}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">{tAttest("signersHint")}</p>
          </section>
        )}

        {forwarding && (
          <ForwardSection invoice={invoice} people={people} onDone={() => goUp("/invoices")} />
        )}

        <CardFooterBar>
          {can.canForward ? (
            <Button
              variant="ghost"
              disabled={tr.busy}
              aria-expanded={forwarding}
              onClick={() => setForwarding(!forwarding)}
            >
              {tRecord("forward")}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-3">
            {blocker && <span className="text-xs text-muted">{tErr(blocker)}</span>}
            <Button
              disabled={Boolean(blocker) || tr.busy}
              loading={tr.pending === "attest"}
              onClick={() =>
                void tr.run({
                  action: "attest",
                  rows: payload,
                  amount: totalOre!,
                  rounding: rounding ?? null,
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
