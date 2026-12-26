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
import { DateInput, Field, FieldGroup, Input, LockedValue } from "@/components/ui/field";
import { IconChevronDown, IconPerson, IconUsers } from "@/components/ui/icons";
import { Button, PlainButton } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { ViewToggle } from "@/components/ui/view-toggle";
import { AllocationEditor, makeRow, type AllocationRow } from "@/components/allocation-editor";
import { ReceiptPanelSource, useOpenReceiptPanel } from "@/components/receipt/receipt-panel";
import { useMutation } from "@/components/shell/use-mutation";
import { useQuery } from "@/components/shell/use-query";
import { useProgressRouter } from "@/components/shell/route-progress";
import { oreToSEK, parseSEK, sekToInput, sekToOre } from "@/lib/domain/money";
import { attestBlocker, costTotal, isValidOcr, parseRounding } from "@/lib/domain/supplier-invoice";
import { isCompleteDate } from "@/lib/domain/date";
import { matchSupplier } from "@/lib/domain/payment-ref";
import type { CostCenter } from "@/lib/domain/types";
import type { FortnoxSupplier } from "@/lib/fortnox";
import type { AttestReach } from "@/lib/data/supplier-invoices";
import type { InboxDocument } from "@/lib/data/invoice-inbox";
import type { CreateSupplierInvoice } from "@/lib/api/schemas/supplier-invoice";
import { useAttestRows } from "../invoice-shared";
import { useScanMarks, type ScanField } from "../scan-marks";
import { ReadingStatus } from "@/components/receipt/reading-status";
import { allocationColor, useReceiptRows } from "@/components/receipt/use-receipt-rows";
import { ReceiptRowsList } from "@/components/receipt/receipt-rows-list";
import { useDocumentScans } from "./use-document-scans";
import { InkorgPicker } from "./inkorg-picker";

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
  const tWorkspace = useTranslations("invoices.workspace");
  const tInkorg = useTranslations("invoices.inkorg");
  const tErr = useTranslations("errors");
  const tReceipt = useTranslations("receipt");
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
  // Only the first is read, once it is on the form, not as it arrived (use-document-scans.ts).
  const reading = useDocumentScans(first, put);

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

  const scan = useScanMarks(first?.scan ? [first.scan] : []);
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
    waiting: first != null && !["read", "failed"].includes(reading.stateOf(first.id) ?? ""),
  });

  // ── Money ───────────────────────────────────────────────────────────────
  const total = facts.amount.trim() ? parseSEK(facts.amount) : null;
  const totalOre = total == null || total <= 0 ? null : sekToOre(total);
  const rounding = parseRounding(facts.rounding);
  const roundingOk = rounding !== undefined;
  const ocrBad = facts.ocr.trim() !== "" && !isValidOcr(facts.ocr);
  const costOre = totalOre == null ? null : costTotal(totalOre, rounding);

  // ── Fortnox's register ─────────────────────────────────────────────────
  const suppliers = useQuery<FortnoxSupplier[]>(canPickSupplier ? "/api/fortnox/suppliers" : null);
  const register = suppliers.data ?? [];
  const supplierNo =
    facts.fortnoxSupplierNumber ||
    (typed.has("fortnoxSupplierNumber") ? "" : (matchSupplier(facts, register)?.number ?? ""));
  const supplier = register.find((s) => s.number === supplierNo) ?? null;

  // ── Documents ──────────────────────────────────────────────────────────
  // The panel shows the invoice's own documents, or goes through the rest of the Inkorg for one to link: while there is
  // none, and when more are asked for (inkorg-picker.tsx).
  const [addingMore, setAddingMore] = useState(false);
  const choosing = addingMore || picked.length === 0;
  const listed = choosing ? docs.filter((d) => !ids.includes(d.id)) : picked;
  const [shownId, setShownId] = useState<string | null>(initialDocumentId);
  const shown = listed.find((d) => d.id === shownId) ?? listed[0];
  const openPanel = useOpenReceiptPanel();
  const link = (id: string) => {
    setIds((cur) => (cur.includes(id) ? cur : [...cur, id]));
    setShownId(id);
    setAddingMore(false);
  };
  const unlink = (id: string) => {
    setIds((cur) => cur.filter((x) => x !== id));
    setShownId(id);
  };
  // An uploaded file is one in the Inkorg like any other: shown there, to be linked or left.
  async function uploadFile(file: File) {
    const form = new FormData();
    form.append("file", file);
    const made = await upload.mutate<InboxDocument>("/api/supplier-invoice-documents", {
      body: form,
      key: file.name,
    });
    if (!made) return;
    put(made);
    setShownId(made.id);
    setAddingMore(true);
  }

  // ── Fördelning ─────────────────────────────────────────────────────────
  const { payload, others, label: attestLabel } = useAttestRows(rows, costCenters, reach);

  // ── What is missing ────────────────────────────────────────────────────
  const goTo = (key: string) =>
    document
      .querySelector<HTMLElement>(`[data-goto="${key}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  const missing = [
    picked.length === 0 && { label: t("documents"), go: openPanel },
    totalOre == null && { label: tField("amount"), go: () => goTo("amount") },
    !isCompleteDate(facts.dueDate) && { label: tField("dueDate"), go: () => goTo("dueDate") },
    mode === "self" &&
      !facts.description.trim() && {
        label: tField("description"),
        go: () => goTo("description"),
      },
    mode === "self" &&
      payload.length !== rows.length && {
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
        : mode === "self" && missing.length === 0
          ? attestBlocker({
              documentCount: picked.length,
              rows: payload,
              invoiceAmount: totalOre,
              rounding,
            })
          : null;

  const submitLabel =
    mode === "send" ? (assignee ? t("sendTo", { name: assignee.name }) : t("send")) : attestLabel;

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
      rounding: rounding ?? null,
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

  return (
    <PageShell title={t("title")} back="/inbox" width="content">
      <ReceiptPanelSource
        documents={(choosing ? listed.filter((d) => d === shown) : picked).map((d) => ({
          src: `/api/supplier-invoice-documents/${d.id}`,
          mimeType: d.mimeType,
          filename: d.filename,
          label: !choosing && picked.length > 1 ? d.filename : undefined,
          marks: choosing
            ? []
            : [
                ...(d === first && d.scan ? scan.marksFor(d.scan.where) : []),
                ...rowsOf.marksFor(`/api/supplier-invoice-documents/${d.id}`),
              ],
        }))}
        arrange={
          choosing
            ? undefined
            : {
                keys: picked.map((d) => d.id),
                onReorder: setIds,
                onRemove: unlink,
                removeLabel: t("unlink"),
                onAdd: () => setAddingMore(true),
                disabled: create.busy,
              }
        }
        undecided={picked.length === 0}
        onFile={(f) => void uploadFile(f)}
        uploading={upload.busy}
        multiple
        uploadCopy={{
          lead: tInkorg("dropLead"),
          leadShort: tInkorg("pickLead"),
          action: tInkorg("pick"),
          addLabel: choosing ? t("upload") : tReceipt("addDocument"),
        }}
      />
      {choosing && (
        <InkorgPicker
          documents={listed}
          shown={shown}
          onShow={setShownId}
          onLink={link}
          onClose={picked.length > 0 ? () => setAddingMore(false) : undefined}
          disabled={create.busy}
        />
      )}

      <div className="space-y-6">
        {/* A phone's panel is put away while the form is read, so the way back to the Inkorg is on the page. */}
        {picked.length === 0 && (
          <Button variant="secondary" onClick={openPanel} className="w-full md:hidden">
            {t("pickFirst")}
          </Button>
        )}
        {/* How the reading of the documents went, in one line over the form (components/receipt/reading-status.tsx). */}
        <ReadingStatus
          kind="invoice"
          docs={picked.slice(0, 1).map((d) => ({
            src: d.id,
            steps: reading.steps[d.id] ?? [],
            state: reading.stateOf(d.id),
          }))}
          found={
            Object.keys(read).length > 0
              ? t("readFound", { count: Object.keys(read).length })
              : null
          }
        />
        <Card>
          <CardBody className="space-y-3">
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
                      <FieldGroup label={tField("bankgiro")}>
                        {/* The leverantör's own, from the register: never typed here. What the invoice prints is
                            still kept (facts.bankgiro), for kontering to warn when the two differ. */}
                        <LockedValue
                          value={supplier?.bankgiro}
                          empty={supplier ? "-" : t("giroFromSupplier")}
                        />
                      </FieldGroup>
                    </div>
                    <div {...cell("plusgiro", "@4xl:col-span-2")}>
                      <FieldGroup label={tField("plusgiro")}>
                        {/* The leverantör's own, from the register: never typed here. What the invoice prints is
                            still kept (facts.plusgiro), for kontering to warn when the two differ. */}
                        <LockedValue
                          value={supplier?.plusgiro}
                          empty={supplier ? "-" : t("giroFromSupplier")}
                        />
                      </FieldGroup>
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
                    onRate={rowsOf.setRate}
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
