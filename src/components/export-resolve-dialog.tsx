"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { CancelButton } from "@/components/ui/cancel-button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { Issue, Notice } from "@/components/ui/notice";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useMutation } from "@/components/shell/use-mutation";
import type { ResolveExport } from "@/lib/api/schemas/expense";
import { IconCheck } from "@/components/ui/icons";

type Outcome = ResolveExport["outcome"];

/** Asks whether the voucher exists in Fortnox. "It is not there" makes it exportable again,
 * which files it twice if wrong, so it asks how they know. */
export function ExportResolveDialog({
  record,
  id,
  label,
  by,
  onClose,
  onResolved,
}: {
  /** What was being exported. Both have the route `export/resolve`. */
  record: "expense" | "income";
  id: string;
  label: string;
  /** Whose export it was. Null if they have since been removed. */
  by: string | null;
  onClose: () => void;
  onResolved: () => void;
}) {
  const t = useTranslations("bookkeeping.resolve");
  const { busy, mutate } = useMutation();
  const [outcome, setOutcome] = useState<Outcome>("exists");
  const [series, setSeries] = useState("");
  const [number, setNumber] = useState("");
  const [comment, setComment] = useState("");

  const parsedNumber = Number(number.trim());
  const blocker =
    outcome === "exists"
      ? !series.trim() || !Number.isInteger(parsedNumber) || parsedNumber <= 0
        ? t("voucherRequired")
        : null
      : !comment.trim()
        ? t("reasonRequired")
        : null;

  async function submit() {
    const body: ResolveExport =
      outcome === "exists"
        ? {
            outcome,
            series: series.trim(),
            number: parsedNumber,
            comment: comment.trim() || undefined,
          }
        : { outcome, comment: comment.trim() };
    const done = await mutate(
      `/api/${record === "expense" ? "expenses" : "income/reports"}/${id}/export/resolve`,
      {
        body,
        error: t("failed"),
        success: outcome === "exists" ? t("markedExported", { record }) : t("released", { record }),
      },
    );
    if (done) onResolved();
  }

  return (
    <Modal label={t("title", { id: label })} onClose={onClose} className="sm:max-w-lg">
      <ModalHeader title={t("title", { id: label })} />
      <ModalBody>
        <Notice tone="info">{by ? t("explain", { name: by }) : t("explainUnknown")}</Notice>
        <SegmentedControl<Outcome>
          options={[
            { value: "exists", label: t("exists") },
            { value: "none", label: t("none") },
          ]}
          value={outcome}
          onChange={setOutcome}
        />
        {outcome === "exists" ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("series")} requirement="required">
                <Input value={series} onChange={(e) => setSeries(e.target.value)} placeholder="A" />
              </Field>
              <Field label={t("number")} requirement="required">
                <Input
                  inputMode="numeric"
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  placeholder="123"
                />
              </Field>
            </div>
            <Field label={t("comment")} requirement="optional">
              <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
          </>
        ) : (
          <>
            {/* About the choice just made, right under it. */}
            <Issue tone="danger" className="-mt-1">
              {t("noneWarning", { record })}
            </Issue>
            <Field label={t("reason")} requirement="required">
              <Textarea
                rows={3}
                value={comment}
                placeholder={t("reasonPlaceholder")}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
          </>
        )}
      </ModalBody>
      <ModalFooter blocker={blocker}>
        <span />
        <div className="flex gap-2.5">
          <CancelButton onClick={onClose} />
          <Button
            variant={outcome === "none" ? "danger" : "primary"}
            loading={busy}
            disabled={blocker !== null}
            onClick={submit}
          >
            {outcome !== "none" && <IconCheck className="size-4" />}
            {outcome === "exists" ? t("markExported") : t("release")}
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}
