"use client";

// Making an event as a form, so "Onsdagspub" and "onsdagspub " cannot become two nights. Renaming happens in place on the event page.
import { useStock } from "@/components/stock/stock-context";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { DateInput, Field, Input } from "@/components/ui/field";
import { Modal, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { useMutation } from "@/components/shell/use-mutation";
import type { CreateStockEvent } from "@/lib/api/schemas/stock";
import { today } from "@/lib/domain/date";
import { IconPlus, IconX } from "@/components/ui/icons";

export function EventDialog({
  onClose,
  date: initialDate,
}: {
  onClose: () => void;
  /** The day it is made on, when picked in the calendar. Today otherwise. */
  date?: string;
}) {
  const t = useTranslations("stock");
  const { href, stock } = useStock();
  const router = useRouter();
  const { pending, mutate } = useMutation();
  const [name, setName] = useState("");
  const [date, setDate] = useState(initialDate ?? today());

  const named = name.trim() !== "";
  const dated = date !== "";
  const title = t("event.new");

  async function save() {
    const body: CreateStockEvent = { stock, name: name.trim(), date };
    const made = await mutate<{ id: string }>("/api/stock/events", {
      method: "POST",
      body,
      error: t("event.saveFailed"),
    });
    if (!made) return;
    onClose();
    router.push(href(`/events/${made.id}`));
  }

  return (
    <Modal label={title} onClose={onClose} className="max-w-md">
      <ModalHeader title={title} subtitle={t("event.newHint")} />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-inset py-4">
        <Field
          label={t("event.field.name")}
          hint={t("event.field.nameHint")}
          requirement="required"
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("event.field.namePlaceholder")}
            autoFocus
          />
        </Field>
        <Field label={t("event.field.date")} requirement="required">
          <DateInput value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <ModalFooter blocker={named ? null : t("event.field.nameRequired")}>
        <div className="ml-auto flex items-center gap-2">
          <Button iconOnly={t("cancel")} variant="ghost" onClick={onClose}>
            <IconX className="size-4" />
          </Button>
          <Button onClick={save} disabled={!named || !dated || pending !== null}>
            <IconPlus className="size-4" />
            {t("event.create")}
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}
