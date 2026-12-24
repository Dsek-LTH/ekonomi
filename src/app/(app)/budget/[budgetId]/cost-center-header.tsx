// A cost-centre sheet's name and its own actions. The name is the page's title (budget-client.tsx), with the budget's
// name over it. The actions (repoint, copy, duplicate, drop) are in a ⋯ on the sheet's entry in the sidebar, so the
// sheet starts right under the title line. A sheet need not be linked (BudgetCostCenter in schema.prisma): its name
// is then an editable label, and "Koppla till kostnadsställe" ends that state.
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { EditableText } from "@/components/ui/editable-text";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { Modal, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { IconCheck, IconCopy, IconDots, IconLink, IconTrash, IconX } from "@/components/ui/icons";
import { Tag } from "@/components/ui/status-pill";
import { useConfirm } from "@/components/confirm-dialog";
import { sheetName } from "@/lib/budget";
import type { CostCenter } from "@/lib/domain/types";
import type { ApiFn, BudgetCC } from "./budget-types";

const sheetUrl = (cc: BudgetCC) => `/api/budget-sheets/${cc.id}`;

/** The page title for a sheet: the code and the name, or for an unlinked sheet its label, edited in place. */
export function SheetTitle({ cc, canEdit, api }: { cc: BudgetCC; canEdit: boolean; api: ApiFn }) {
  const t = useTranslations("budget.sheet");
  const linked = cc.costCenter;
  if (linked)
    return (
      <span>
        <span className="mr-2 text-muted tabular-nums">{linked.code}</span>
        {linked.name}
      </span>
    );
  return (
    <span className="flex min-w-0 items-center gap-2">
      <EditableText
        value={cc.label ?? ""}
        label={t("renameSheet")}
        placeholder={t("sheetNamePlaceholder")}
        disabled={!canEdit}
        onSave={(v) => api(sheetUrl(cc), "PATCH", { label: v })}
      />
      <Tag tone="warning">{t("unlinked")}</Tag>
    </span>
  );
}

/** The ⋯ on a sheet's sidebar entry: everything that acts on the whole sheet, "Ta bort" apart at the end. */
export function SheetMenu({
  cc,
  available,
  api,
  onClone,
  onCopyContents,
  onRemoved,
  className,
}: {
  cc: BudgetCC;
  available: CostCenter[];
  api: ApiFn;
  onClone: () => void;
  onCopyContents: () => void;
  onRemoved: () => void;
  className?: string;
}) {
  const t = useTranslations("budget.sheet");
  const confirm = useConfirm();
  const [linking, setLinking] = useState(false);
  const name = sheetName(cc, t("unnamed"));

  async function remove() {
    const ok = await confirm({
      title: t("removeTitle", { name }),
      message: t("removeMessage"),
      confirmLabel: t("remove"),
      tone: "danger",
    });
    if (!ok) return;
    if (await api(sheetUrl(cc), "DELETE")) onRemoved();
  }

  return (
    <>
      <div className={className}>
        <Menu
          label={t("sheetActionsFor", { name })}
          align="start"
          // A small mark of its own, not a ghost button: a 32px fill filled the row and its grey sat on the
          // selection's pink. A tint of ink reads on both the pink and the white.
          trigger={<IconDots className="size-4" />}
          triggerClassName="flex size-6 items-center justify-center rounded-full text-muted transition-colors hover:bg-foreground/[0.07] hover:text-foreground aria-expanded:bg-foreground/[0.07] aria-expanded:text-foreground"
        >
          <MenuItem onClick={() => setLinking(true)}>
            <IconLink className="size-4 shrink-0" />
            {cc.costCenter ? t("changeCostCenter") : t("linkToAria")}
          </MenuItem>
          {cc.accounts.length > 0 && (
            <MenuItem onClick={onCopyContents}>{t("copyContents")}</MenuItem>
          )}
          <MenuItem onClick={onClone}>
            <IconCopy className="size-4 shrink-0" />
            {t("clone")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={remove} className="text-danger hover:bg-danger-soft">
            <IconTrash className="size-4 shrink-0" />
            {t("removeFromBudget")}
          </MenuItem>
        </Menu>
      </div>
      {linking && (
        <LinkDialog cc={cc} available={available} api={api} onClose={() => setLinking(false)} />
      )}
    </>
  );
}

/** Which cost centre a sheet is for. Empty unlinks it, and its name becomes a label again. */
function LinkDialog({
  cc,
  available,
  api,
  onClose,
}: {
  cc: BudgetCC;
  available: CostCenter[];
  api: ApiFn;
  onClose: () => void;
}) {
  const t = useTranslations("budget.sheet");
  const tAlloc = useTranslations("allocation");
  const tCommon = useTranslations("common");
  const linked = cc.costCenter;
  const [value, setValue] = useState(linked?.id ?? "");
  const [saving, setSaving] = useState(false);
  const title = linked ? t("changeCostCenter") : t("linkToAria");

  async function save() {
    setSaving(true);
    try {
      if (await api(sheetUrl(cc), "PATCH", { costCenterId: value || null })) onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal label={title} onClose={onClose} className="max-w-md">
      <ModalHeader title={title} />
      <div className="px-inset py-4">
        <Combobox
          options={[
            { value: "", label: t("unlinked") },
            // The current one stays in the list so its value has a label.
            ...(linked
              ? [{ value: linked.id, label: `${linked.code} - ${linked.name}`, short: linked.code }]
              : []),
            ...available.map((c) => ({
              value: c.id,
              label: `${c.code} - ${c.name}`,
              short: c.code,
            })),
          ]}
          value={value}
          onChange={setValue}
          placeholder={t("linkTo")}
          searchPlaceholder={tAlloc("search")}
          emptyText={t("noFreeCostCenters")}
          aria-label={t("linkToAria")}
        />
      </div>
      <ModalFooter>
        <div className="ml-auto flex items-center gap-2">
          <Button iconOnly={tCommon("cancel")} variant="secondary" onClick={onClose}>
            <IconX className="size-4" />
          </Button>
          <Button onClick={save} loading={saving} disabled={value === (linked?.id ?? "")}>
            <IconCheck className="size-4" />
            {tCommon("settingsForm.save")}
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}
