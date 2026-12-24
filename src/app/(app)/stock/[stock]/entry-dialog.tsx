"use client";

// Putting a delivery right: asks what the row should have been, not a second row of the difference.
// Zero, or the remove button, takes the row away entirely (a wrong product is no movement). Who changed what goes to the product's feed.
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Modal, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { useMutation } from "@/components/shell/use-mutation";
import { isQuantityInput, quantity } from "@/lib/stock/quantity";
import type { PatchStockEntry } from "@/lib/api/schemas/stock";
import type { CellarRowDto } from "@/lib/data/stock";
import { IconCheck, IconTrash, IconX } from "@/components/ui/icons";

/** The figure the row shows: positive, in things. Read off the rung the row is about, not `units`, matching api/stock/entries/[id]/route.ts. */
const shown = (row: CellarRowDto): number => {
  const level = row.level ?? 0;
  if (level === 0) return Math.abs(row.units ?? 0);
  return Math.abs(row.open?.[level as 80] ?? 0);
};

export function EntryDialog({ row, onClose }: { row: CellarRowDto; onClose: () => void }) {
  const t = useTranslations("stock");
  const { pending, mutate } = useMutation();
  const was = shown(row);
  const [text, setText] = useState(String(was));

  const parsed = quantity(text);
  const qty = parsed.ok ? parsed.value : was;

  async function save(next: number) {
    const body: PatchStockEntry = { qty: next };
    const done =
      next === 0
        ? await mutate(`/api/stock/entries/${row.id}`, {
            method: "DELETE",
            error: t("entry.failed"),
          })
        : await mutate(`/api/stock/entries/${row.id}`, {
            method: "PATCH",
            body,
            error: t("entry.failed"),
          });
    if (done !== null) onClose();
  }

  return (
    <Modal label={t("entry.title")} onClose={onClose} className="max-w-md">
      <ModalHeader
        title={t("entry.title")}
        subtitle={t("entry.hint", {
          kind: t(`kind.${row.kind}`),
          date: row.occurredAt ?? row.at.slice(0, 10),
        })}
      />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-inset py-4">
        <Field label={t("entry.qty")} hint={t("entry.qtyHint", { was })} requirement="required">
          <Input
            value={text}
            inputMode="numeric"
            className="tabular-nums"
            autoFocus
            onChange={(e) => isQuantityInput(e.target.value) && setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save(qty);
            }}
          />
        </Field>
      </div>
      <ModalFooter blocker={qty === was ? t("entry.unchanged") : null}>
        <Button
          iconOnly={t("entry.remove")}
          variant="ghost"
          onClick={() => void save(0)}
          disabled={pending !== null}
        >
          <IconTrash className="size-4" />
        </Button>
        <div className="flex gap-2">
          <Button iconOnly={t("cancel")} variant="ghost" onClick={onClose}>
            <IconX className="size-4" />
          </Button>
          <Button onClick={() => void save(qty)} disabled={pending !== null || qty === was}>
            <IconCheck className="size-4" />
            {t("entry.save")}
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}
