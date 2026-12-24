"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useMutation } from "@/components/shell/use-mutation";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { IconX } from "@/components/ui/icons";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { Notice } from "@/components/ui/notice";
import type { TaskPatch } from "@/lib/api/schemas/closing";
import type { ClosingTaskView } from "@/lib/data/closing-tasks";

/** How a task is done and what was noted about it. Each field saves when it is left. */
export function TaskDialog({
  url,
  task,
  canWork,
  onClose,
}: {
  url: string;
  /** Its title already the one to show, also for an area. */
  task: ClosingTaskView;
  canWork: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("closing.tasks");
  const { pending, mutate } = useMutation();
  const [title, setTitle] = useState(task.title);
  const [guide, setGuide] = useState(task.guide);
  const [note, setNote] = useState(task.note);

  const save = (body: TaskPatch, key: string) =>
    mutate(url, { method: "PATCH", key, body, error: t("saveFailed") });

  // Escape closes without leaving the field, which would lose what was written in it.
  const close = () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onClose();
  };

  return (
    <Modal label={task.title} onClose={close}>
      <ModalHeader title={task.title} />
      <ModalBody>
        {canWork ? (
          <>
            {task.area === null && (
              <Field label={t("title")}>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => {
                    const next = title.trim();
                    if (!next) setTitle(task.title);
                    else if (next !== task.title) void save({ title: next }, "title");
                  }}
                  aria-busy={pending === "title" || undefined}
                />
              </Field>
            )}
            <Field label={t("guide")} hint={t("guideHint")}>
              <Textarea
                rows={6}
                value={guide}
                onChange={(e) => setGuide(e.target.value)}
                onBlur={() => guide.trim() !== task.guide && void save({ guide }, "guide")}
                aria-busy={pending === "guide" || undefined}
              />
            </Field>
            <LastYear note={task.lastYearNote} />
            <Field label={t("note")} hint={t("noteHint")}>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onBlur={() => note.trim() !== task.note && void save({ note }, "note")}
                aria-busy={pending === "note" || undefined}
              />
            </Field>
          </>
        ) : (
          <>
            <Written label={t("guide")} text={task.guide} />
            <LastYear note={task.lastYearNote} />
            <Written label={t("note")} text={task.note} />
            {!task.guide && !task.lastYearNote && !task.note && (
              <p className="text-sm text-muted">{t("nothingWritten")}</p>
            )}
          </>
        )}
      </ModalBody>
      <ModalFooter>
        <div className="ml-auto">
          <Button iconOnly={t("close")} variant="secondary" onClick={close}>
            <IconX className="size-4" />
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}

function LastYear({ note }: { note: string }) {
  const t = useTranslations("closing.tasks");
  if (!note) return null;
  return (
    <Notice tone="info">
      <p className="font-medium">{t("fromLastYear")}</p>
      <p className="whitespace-pre-wrap">{note}</p>
    </Notice>
  );
}

function Written({ label, text }: { label: string; text: string }) {
  if (!text) return null;
  return (
    <div className="text-sm">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="whitespace-pre-wrap">{text}</p>
    </div>
  );
}
