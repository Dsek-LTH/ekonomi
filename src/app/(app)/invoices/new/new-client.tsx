"use client";

// A levfaktura made of documents in the Inkorg, the way an utlägg is made of its receipts (expenses/new): the
// documents in the panel, picked from the Inkorg or dropped there, the facts read off the first, and then either the
// fördelning, sent for attest as an utlägg is, or the person who is to fördela it.
import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { ActionBar, type MissingItem } from "@/components/action-bar";
import { AttestUnits } from "@/components/attest-units";
import { Card, CardBody } from "@/components/ui/card";
import { AmountInput } from "@/components/ui/amount-input";
import { Combobox } from "@/components/ui/combobox";
import { DateInput, Field, FieldGroup, Input } from "@/components/ui/field";
import { IconChevronDown, IconPerson, IconUsers } from "@/components/ui/icons";
import { PlainButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { cn } from "@/lib/ui/utils";
import { ViewToggle } from "@/components/ui/view-toggle";
import { AllocationEditor, makeRow, type AllocationRow } from "@/components/allocation-editor";
import { ReceiptPanelSource } from "@/components/receipt/receipt-panel";
import { useMutation } from "@/components/shell/use-mutation";
import { useQuery } from "@/components/shell/use-query";
import { useProgressRouter } from "@/components/shell/route-progress";
import { oreToSEK, parseOre, parseSEK, sekToInput, sekToOre } from "@/lib/domain/money";
import { costTotal, isValidOcr, isValidRounding } from "@/lib/domain/supplier-invoice";
import { isCompleteDate } from "@/lib/domain/date";
import { matchSupplier } from "@/lib/domain/payment-ref";
import { formatSEK } from "@/lib/ui/format";
import { useFormat } from "@/lib/ui/use-format";
import type { CostCenter } from "@/lib/domain/types";
import type { FortnoxSupplier } from "@/lib/fortnox";
import type { AttestReach } from "@/lib/data/supplier-invoices";
import type { InboxDocument } from "@/lib/data/invoice-inbox";
import type { CreateSupplierInvoice, KonteringRow } from "@/lib/api/schemas/supplier-invoice";
import { useScanMarks, type ScanField } from "../scan-marks";
import { ReadingStatus } from "@/components/receipt/reading-status";
import { allocationColor, useReceiptRows } from "@/components/receipt/use-receipt-rows";
import { ReceiptRowsList } from "@/components/receipt/receipt-rows-list";
import { useDocumentScans } from "./use-document-scans";

type Mode = "send" | "self";

/** The facts as typed, every one a string in the form. */
interface Facts {
  supplierName: string;
  supplierOrgNo: string;
  fortnoxSupplierNumber: string;
  description: string;
  amount: string;
  rounding: string;
  dueDate: string;
  invoiceDate: string;
  invoiceNumber: string;
  ocr: string;
  bankgiro: string;
  plusgiro: string;
  ourReference: string;
  yourReference: string;
}

const EMPTY: Facts = {
  supplierName: "",
  supplierOrgNo: "",
  fortnoxSupplierNumber: "",
  description: "",
  amount: "",
  rounding: "",
  dueDate: "",
  invoiceDate: "",
  invoiceNumber: "",
  ocr: "",
  bankgiro: "",
  plusgiro: "",
  ourReference: "",
  yourReference: "",
};

/** What a document's scan says, as the form's strings. Nothing for what it does not say. */
function factsOf(d: InboxDocument | undefined): Partial<Facts> {
  const f = d?.scan?.fields;
  if (!f) return {};
  const out: Partial<Facts> = {};
  if (f.amount != null) out.amount = sekToInput(oreToSEK(f.amount));
  if (f.rounding) out.rounding = sekToInput(oreToSEK(f.rounding));
  for (const k of [
    "supplierName",
    "supplierOrgNo",
    "dueDate",
    "invoiceDate",
    "invoiceNumber",
    "ocr",
    "bankgiro",
    "plusgiro",
    "ourReference",
    "yourReference",
  ] as const) {
    if (f[k]) out[k] = String(f[k]);
  }
  if (d?.supplierNumber) out.fortnoxSupplierNumber = d.supplierNumber;
  return out;
}

export function NewInvoiceClient({
  documents,
  initialDocumentId,
  costCenters,
  reach,
  assignees,
  units,
  canPickSupplier,
}: {
  documents: InboxDocument[];
  initialDocumentId: string | null;
  costCenters: CostCenter[];
  reach: AttestReach;
  assignees: { id: string; name: string; units: string[] }[];
  units: { id: string; name: string }[];
  /** Fortnox's register is the bookkeeper's to read. Anyone else types the supplier's name. */
  canPickSupplier: boolean;
}) {
  const t = useTranslations("invoices.new");
  const tField = useTranslations("invoices.field");
  const tAllocate = useTranslations("invoices.allocate");
  const tAction = useTranslations("invoices.action");
  const tWorkspace = useTranslations("invoices.workspace");
  const tInkorg = useTranslations("invoices.inkorg");
  const tErr = useTranslations("errors");
  const { date } = useFormat();
  const router = useProgressRouter();
  const create = useMutation();
  const upload = useMutation();

  // The Inkorg as the page got it, with each document read on the form put in its place, and those uploaded here added.
  const [docs, setDocs] = useState(documents);
  const put = useCallback(
    (row: InboxDocument) =>
      setDocs((cur) =>
        cur.some((d) => d.id === row.id)
          ? cur.map((d) => (d.id === row.id ? row : d))
          : [...cur, row],
      ),
    [],
  );
  const byId = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  // The documents on the invoice, in order: the first is the invoice, the rest its specification.
  const [ids, setIds] = useState<string[]>(initialDocumentId ? [initialDocumentId] : []);
  const picked = useMemo(() => ids.flatMap((id) => byId.get(id) ?? []), [ids, byId]);
  const first = picked[0];
  // Each document is read once it is on the form, not as it arrived (use-document-scans.ts).
  const reading = useDocumentScans(picked, put);

  // What the first document says fills every field nobody has typed in. A field typed in is the typist's.
  const [typed, setTyped] = useState<Set<keyof Facts>>(new Set());
  const [own, setOwn] = useState<Facts>(EMPTY);
  const read = factsOf(first);
  const facts: Facts = Object.fromEntries(
    (Object.keys(EMPTY) as (keyof Facts)[]).map((k) => [
      k,
      typed.has(k) ? own[k] : (read[k] ?? ""),
    ]),
  ) as unknown as Facts;
  const set = (k: keyof Facts) => (value: string) => {
    setOwn((f) => ({ ...f, [k]: value }));
    setTyped((s) => new Set(s).add(k));
  };

  const scan = useScanMarks(picked.flatMap((d) => (d.scan ? [d.scan] : [])));
  /** A field's cell in the grid: its scan mark's props, with its place in the grid added to their class. */
  const cell = (f: ScanField, place: string) => {
    const props = scan.target(f);
    return { ...props, className: cn(props.className, place) };
  };
  // "Ytterligare uppgifter", open as Fortnox has it, folded by whoever wants it out of the way.
  const [moreOpen, setMoreOpen] = useState(true);

  // ── Who fördelar ────────────────────────────────────────────────────────
  const unitName = (id: string | null) => units.find((u) => u.id === id)?.name ?? null;
  // The member it came from, else somebody answering for the unit the document points at.
  const suggestedUnit = unitName(first?.suggestedUnitId ?? null);
  const suggestedAssignee =
    (first?.senderId && assignees.some((a) => a.id === first.senderId) && first.senderId) ||
    (suggestedUnit && assignees.find((a) => a.units.includes(suggestedUnit))?.id) ||
    "";
  const [mode, setMode] = useState<Mode>("send");
  const [assigneePicked, setAssigneePicked] = useState<string | null>(null);
  const assigneeId = assigneePicked ?? suggestedAssignee;
  const assignee = assignees.find((a) => a.id === assigneeId) ?? null;

  const [rows, setRows] = useState<AllocationRow[]>([makeRow("")]);
  // The invoice's rows, read once it is split in two or more fördelning rows: each given to one of them, whose amount
  // becomes the sum of its rows (components/receipt/use-receipt-rows.ts).
  const rowFiles = useMemo(
    () => picked.map((d) => ({ src: `/api/supplier-invoice-documents/${d.id}` })),
    [picked],
  );
  const rowsOf = useReceiptRows({
    files: rowFiles,
    allocations: rows,
    setAllocations: setRows,
    lazy: true,
    kind: "invoice",
  });
  const split = rows.length > 1;

  // ── Money ───────────────────────────────────────────────────────────────
  const total = facts.amount.trim() ? parseSEK(facts.amount) : null;
  const totalOre = total == null || total <= 0 ? null : sekToOre(total);
  const roundingOre = facts.rounding.trim() ? parseOre(facts.rounding) : 0;
  const roundingOk = isValidRounding(roundingOre);
  const ocrBad = facts.ocr.trim() !== "" && !isValidOcr(facts.ocr);
  const costOre = totalOre == null ? null : costTotal(totalOre, roundingOk ? roundingOre : 0);

  // ── Fortnox's register ─────────────────────────────────────────────────
  const suppliers = useQuery<FortnoxSupplier[]>(canPickSupplier ? "/api/fortnox/suppliers" : null);
  const register = suppliers.data ?? [];
  const supplierNo =
    facts.fortnoxSupplierNumber ||
    (typed.has("fortnoxSupplierNumber") ? "" : (matchSupplier(facts, register)?.number ?? ""));
  const supplier = register.find((s) => s.number === supplierNo) ?? null;

  // ── Documents ──────────────────────────────────────────────────────────
  const free = docs.filter((d) => !ids.includes(d.id));
  async function uploadFile(file: File) {
    const form = new FormData();
    form.append("file", file);
    const made = await upload.mutate<InboxDocument>("/api/supplier-invoice-documents", {
      body: form,
      key: file.name,
    });
    if (made) {
      put(made);
      setIds((cur) => [...cur, made.id]);
    }
  }

  // ── Fördelning ─────────────────────────────────────────────────────────
  const unitOf = useMemo(
    () => new Map(costCenters.map((c) => [c.code, c.resultUnit ?? null])),
    [costCenters],
  );
  const mayAttest = (code: string) => reach.all || reach.units.includes(unitOf.get(code) ?? "");
  const chosen = rows.filter((r) => r.costCenterCode);
  const others = [
    ...new Set(
      chosen
        .filter((r) => !mayAttest(r.costCenterCode))
        .map((r) => unitOf.get(r.costCenterCode) ?? r.costCenterCode),
    ),
  ];
  const payload: KonteringRow[] = chosen.map((r) => ({
    costCenterCode: r.costCenterCode,
    amount: split && r.amount.trim() ? parseOre(r.amount) : null,
    comment: r.comment.trim() || null,
  }));
  const splitSum = payload.reduce((s, r) => s + (r.amount ?? 0), 0);
  const splitOk = !split || (costOre != null && splitSum === costOre);

  // ── What is missing ────────────────────────────────────────────────────
  const goTo = (key: string) =>
    document
      .querySelector<HTMLElement>(`[data-goto="${key}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  const missing = [
    picked.length === 0 && { label: t("documents"), go: () => goTo("documents") },
    totalOre == null && { label: tField("amount"), go: () => goTo("amount") },
    !isCompleteDate(facts.dueDate) && { label: tField("dueDate"), go: () => goTo("dueDate") },
    mode === "self" &&
      !facts.description.trim() && {
        label: tField("description"),
        go: () => goTo("description"),
      },
    mode === "self" &&
      (chosen.length !== rows.length || chosen.length === 0) && {
        label: t("distribution"),
        go: () => goTo("distribution"),
      },
    mode === "send" && !assignee && { label: t("assignee"), go: () => goTo("distribution") },
  ].filter((m): m is Exclude<MissingItem, string> => Boolean(m));
  const blocker = !roundingOk
    ? "supplierInvoice.badRounding"
    : ocrBad
      ? "supplierInvoice.badOcr"
      : facts.invoiceDate && !isCompleteDate(facts.invoiceDate)
        ? "supplierInvoice.badInvoiceDate"
        : mode === "self" && !splitOk
          ? "supplierInvoice.allocationSumMismatch"
          : null;

  const submitLabel =
    mode === "send"
      ? assignee
        ? t("sendTo", { name: assignee.name })
        : t("send")
      : others.length === 0
        ? tAction("attest")
        : tAction("sendForAttest");

  async function submit() {
    const text = (v: string) => v.trim() || null;
    const body: CreateSupplierInvoice = {
      documentIds: picked.map((d) => d.id),
      description: text(facts.description),
      supplierName: supplier?.name ?? text(facts.supplierName),
      supplierOrgNo: text(facts.supplierOrgNo),
      fortnoxSupplierNumber: supplier?.number ?? null,
      invoiceNumber: text(facts.invoiceNumber),
      invoiceDate: facts.invoiceDate || null,
      dueDate: facts.dueDate,
      amount: totalOre!,
      rounding: roundingOre || null,
      ocr: text(facts.ocr),
      bankgiro: text(facts.bankgiro),
      plusgiro: text(facts.plusgiro),
      ourReference: text(facts.ourReference),
      yourReference: text(facts.yourReference),
      ...(mode === "self" ? { rows: payload } : { assigneeId: assignee!.id }),
    };
    const made = await create.mutate<{ id: string }>("/api/supplier-invoices", {
      body,
      success: mode === "send" ? t("sent", { name: assignee!.name }) : t("created"),
      refresh: false,
    });
    if (made) router.push(`/invoices/${made.id}`);
  }

  const docLabel = (d: InboxDocument) =>
    [
      d.supplier ?? d.filename,
      d.scan?.fields.amount != null && formatSEK(oreToSEK(d.scan.fields.amount)),
    ]
      .filter(Boolean)
      .join(" - ");

  return (
    <PageShell title={t("title")} back="/inbox" width="content">
      <ReceiptPanelSource
        documents={picked.map((d) => ({
          src: `/api/supplier-invoice-documents/${d.id}`,
          mimeType: d.mimeType,
          filename: d.filename,
          label: picked.length > 1 ? d.filename : undefined,
          marks: [
            ...(d.scan ? scan.marksFor(d.scan.where) : []),
            ...rowsOf.marksFor(`/api/supplier-invoice-documents/${d.id}`),
          ],
        }))}
        onFile={(f) => void uploadFile(f)}
        uploading={upload.busy}
        multiple
        arrange={{
          keys: picked.map((d) => d.id),
          onReorder: setIds,
          onRemove: (id) => setIds((cur) => cur.filter((x) => x !== id)),
          disabled: create.busy,
        }}
        uploadCopy={{
          lead: tInkorg("dropLead"),
          leadShort: tInkorg("pickLead"),
          action: tInkorg("pick"),
          addLabel: t("addMore"),
        }}
        emptyTitle={t("pickFirst")}
        emptyDescription={t("pickFirstLead")}
      />

      <div className="space-y-6">
        {picked.map(
          (d) =>
            d.returned && (
              <Notice key={d.id}>
                {d.returned.from
                  ? tInkorg("returned", { unit: d.returned.from, reason: d.returned.reason })
                  : tInkorg("returnedNoUnit", { reason: d.returned.reason })}
              </Notice>
            ),
        )}
        {/* How the reading of the documents went, in one line over the form (components/receipt/reading-status.tsx). */}
        <ReadingStatus
          kind="invoice"
          docs={picked.map((d) => ({
            src: d.id,
            steps: reading.steps[d.id] ?? [],
            state: reading.stateOf(d.id),
            label: picked.length > 1 ? d.filename : undefined,
          }))}
          found={
            Object.keys(read).length > 0
              ? t("readFound", { count: Object.keys(read).length })
              : null
          }
        />
        <Card>
          <CardBody className="space-y-3">
            <div data-goto="documents">
              <FieldGroup label={picked.length ? t("addMore") : t("addDocument")}>
                <Combobox
                  options={free.map((d) => ({
                    value: d.id,
                    label: `${docLabel(d)} - ${date(d.receivedAt)}`,
                  }))}
                  value=""
                  onChange={(id) => id && setIds((cur) => [...cur, id])}
                  placeholder={free.length ? t("addDocument") : t("noDocuments")}
                  searchPlaceholder={t("searchDocument")}
                  disabled={free.length === 0}
                  aria-label={t("addDocument")}
                />
              </FieldGroup>
            </div>

            {/* Laid out as Fortnox lays out a supplier invoice: who and how much on the first row, how to pay and what it
                is on the second, the references and giros under "Ytterligare uppgifter". Twelve columns where the card is
                wide enough (56rem), four beside the document panel (36rem), two on a phone. */}
            <div className="@container">
              <div className="grid grid-cols-2 gap-3 @xl:grid-cols-4 @4xl:grid-cols-12">
                <div {...cell("supplierName", "col-span-2 @4xl:col-span-4")}>
                  {canPickSupplier ? (
                    <FieldGroup label={t("supplier")} requirement="optional">
                      <Combobox
                        options={register.map((s) => ({
                          value: s.number,
                          label: s.name,
                          short: s.name,
                        }))}
                        value={supplierNo}
                        onChange={set("fortnoxSupplierNumber")}
                        allowClear
                        placeholder={
                          suppliers.loading
                            ? tWorkspace("loadingSuppliers")
                            : tWorkspace("pickSupplier")
                        }
                        searchPlaceholder={tWorkspace("searchSupplier")}
                        aria-label={t("supplier")}
                      />
                      {!supplier && !suppliers.loading && facts.supplierName && (
                        <p className="mt-1 truncate text-xs text-muted">
                          {tWorkspace("supplierNotInRegister", { name: facts.supplierName })}
                        </p>
                      )}
                    </FieldGroup>
                  ) : (
                    <Field label={t("supplier")} requirement="optional">
                      <Input
                        value={facts.supplierName}
                        maxLength={120}
                        onChange={(e) => set("supplierName")(e.target.value)}
                      />
                    </Field>
                  )}
                </div>
                <div {...cell("invoiceDate", "@4xl:col-span-2")}>
                  <Field label={tField("invoiceDate")} requirement="optional">
                    <DateInput
                      width="full"
                      value={facts.invoiceDate}
                      onChange={(e) => set("invoiceDate")(e.target.value)}
                    />
                  </Field>
                </div>
                <div {...cell("dueDate", "@4xl:col-span-2")} data-goto="dueDate">
                  <Field label={tField("dueDate")} requirement="required">
                    <DateInput
                      width="full"
                      value={facts.dueDate}
                      onChange={(e) => set("dueDate")(e.target.value)}
                    />
                  </Field>
                </div>
                <div {...cell("amount", "@4xl:col-span-2")} data-goto="amount">
                  <Field label={tField("amount")} requirement="required">
                    <AmountInput
                      width="full"
                      suffix="kr"
                      value={facts.amount}
                      onChange={set("amount")}
                      inputClassName="text-right"
                    />
                  </Field>
                </div>
                <div {...cell("rounding", "@4xl:col-span-2")}>
                  <Field
                    label={tField("rounding")}
                    requirement="optional"
                    error={roundingOk ? undefined : tErr("supplierInvoice.badRounding")}
                  >
                    <Input
                      value={facts.rounding}
                      inputMode="text"
                      placeholder="0,00"
                      onChange={(e) => set("rounding")(e.target.value)}
                      className="text-right tabular-nums"
                    />
                  </Field>
                </div>

                <div {...cell("ocr", "col-span-2 @4xl:col-span-4")}>
                  <Field
                    label={tField("ocr")}
                    requirement="optional"
                    // Fortnox and the bank refuse an OCR without its check digit: a supplier's invoice number
                    // printed as "OCR" is paid by as the invoice number, with the OCR left empty.
                    error={ocrBad ? tErr("supplierInvoice.badOcr") : undefined}
                  >
                    <Input
                      value={facts.ocr}
                      maxLength={40}
                      inputMode="numeric"
                      onChange={(e) => set("ocr")(e.target.value)}
                    />
                  </Field>
                </div>
                <div {...cell("invoiceNumber", "col-span-2 @4xl:col-span-4")}>
                  <Field label={tField("invoiceNumber")} requirement="optional">
                    <Input
                      value={facts.invoiceNumber}
                      maxLength={40}
                      onChange={(e) => set("invoiceNumber")(e.target.value)}
                    />
                  </Field>
                </div>
                <Field
                  label={tField("description")}
                  requirement={mode === "self" ? "required" : "optional"}
                  className="col-span-2 @4xl:col-span-4"
                  data-goto="description"
                >
                  <Input
                    value={facts.description}
                    maxLength={200}
                    placeholder={tAllocate("descriptionPlaceholder")}
                    onChange={(e) => set("description")(e.target.value)}
                  />
                </Field>
              </div>

              <div className="mt-5">
                <PlainButton
                  onClick={() => setMoreOpen(!moreOpen)}
                  aria-expanded={moreOpen}
                  className="flex w-full items-center gap-1.5 text-sm font-semibold"
                >
                  <IconChevronDown
                    className={cn(
                      "size-4 text-brand transition-transform",
                      !moreOpen && "-rotate-90",
                    )}
                  />
                  {t("moreDetails")}
                </PlainButton>
                {moreOpen && (
                  <div className="mt-3 grid grid-cols-2 gap-3 @xl:grid-cols-4 @4xl:grid-cols-12">
                    <div {...cell("ourReference", "col-span-2 @xl:col-span-1 @4xl:col-span-4")}>
                      <Field label={tField("ourReference")} requirement="optional">
                        <Input
                          value={facts.ourReference}
                          maxLength={50}
                          onChange={(e) => set("ourReference")(e.target.value)}
                        />
                      </Field>
                    </div>
                    <div {...cell("yourReference", "col-span-2 @xl:col-span-1 @4xl:col-span-4")}>
                      <Field label={tField("yourReference")} requirement="optional">
                        <Input
                          value={facts.yourReference}
                          maxLength={50}
                          onChange={(e) => set("yourReference")(e.target.value)}
                        />
                      </Field>
                    </div>
                    <div {...cell("bankgiro", "@4xl:col-span-2")}>
                      <Field label={tField("bankgiro")}>
                        {/* The leverantör's own, from the register: never typed here. What the invoice prints is
                            still kept (facts.bankgiro), for kontering to warn when the two differ. */}
                        <Input
                          value={supplier?.bankgiro ?? ""}
                          readOnly
                          placeholder={t("giroFromSupplier")}
                        />
                      </Field>
                    </div>
                    <div {...cell("plusgiro", "@4xl:col-span-2")}>
                      <Field label={tField("plusgiro")}>
                        {/* The leverantör's own, from the register: never typed here. What the invoice prints is
                            still kept (facts.plusgiro), for kontering to warn when the two differ. */}
                        <Input
                          value={supplier?.plusgiro ?? ""}
                          readOnly
                          placeholder={t("giroFromSupplier")}
                        />
                      </Field>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="space-y-3">
            <span data-goto="distribution" />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold">{t("distribution")}</h2>
              <ViewToggle
                labels
                aria-label={t("modeLabel")}
                value={mode}
                onChange={setMode}
                options={[
                  { value: "send", label: t("modeSend"), icon: IconPerson },
                  { value: "self", label: t("modeSelf"), icon: IconUsers },
                ]}
              />
            </div>
            {mode === "send" ? (
              <FieldGroup label={t("assignee")} requirement="required">
                <Combobox
                  options={assignees.map((a) => ({
                    value: a.id,
                    label: a.units.length ? `${a.name} - ${a.units.join(", ")}` : a.name,
                    short: a.name,
                  }))}
                  value={assigneeId}
                  onChange={setAssigneePicked}
                  placeholder={t("assigneePlaceholder")}
                  searchPlaceholder={t("searchPerson")}
                  aria-label={t("assignee")}
                />
                <p className="mt-1 text-xs text-muted">{t("assigneeHint")}</p>
                {suggestedUnit && (
                  <p className="mt-1 text-xs text-muted">
                    {tInkorg("suggested", { unit: suggestedUnit })}
                  </p>
                )}
              </FieldGroup>
            ) : (
              <>
                <AllocationEditor
                  costCenters={costCenters}
                  grossAmount={costOre == null ? 0 : oreToSEK(costOre)}
                  value={rows}
                  onChange={setRows}
                  colorOf={rowsOf.split ? allocationColor : undefined}
                />
                {rowsOf.split && picked.length > 0 && (
                  <ReceiptRowsList
                    kind="invoice"
                    rows={rowsOf.listed}
                    allocations={rows}
                    docLabel={(i) => picked[i]?.filename ?? ""}
                    reading={rowsOf.reading}
                    failed={rowsOf.failed}
                    hovered={rowsOf.hovered}
                    onHover={rowsOf.setHovered}
                    onAssign={rowsOf.assign}
                    attestUnits={others}
                  />
                )}
                {!(rowsOf.split && picked.length > 0) && <AttestUnits units={others} />}
              </>
            )}
          </CardBody>
        </Card>
      </div>

      <ActionBar
        summary={
          <>
            <span className="font-medium tabular-nums">
              {totalOre == null ? "-" : formatSEK(oreToSEK(totalOre))}
            </span>
            {(supplier?.name ?? facts.supplierName) && (
              <span className="truncate text-muted">{supplier?.name ?? facts.supplierName}</span>
            )}
          </>
        }
        missing={missing}
        missingLabel={t("missing")}
        note={blocker ? <span className="text-warning">{tErr(blocker)}</span> : undefined}
        submit={{
          label: submitLabel,
          onClick: () => void submit(),
          disabled: missing.length > 0 || Boolean(blocker) || upload.busy,
          loading: create.busy,
        }}
      />
    </PageShell>
  );
}
