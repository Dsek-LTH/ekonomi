"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, ButtonLink } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/settings-card";
import {
  SettingsForm,
  useDraftPart,
  useDraftRows,
  useSettingsLinkClick,
} from "@/components/settings/settings-draft";
import { type Column } from "@/components/ui/data-table";
import { ClientDataTable, type ClientTabFilter } from "@/components/ui/client-data-table";
import { FieldGroup, Input } from "@/components/ui/field";
import { IconDots, IconLock, IconPlus, IconTrash, IconX, IconTag } from "@/components/ui/icons";
import { EditableText } from "@/components/ui/editable-text";
import { Menu, MenuItem } from "@/components/ui/menu";
import { IconFortnox } from "@/components/shell/fortnox-mark";
import { Tag } from "@/components/ui/status-pill";
import { useTableControls } from "@/lib/data/use-list-query";
import { useConfirm } from "@/components/confirm-dialog";
import { useNotify } from "@/components/shell/notifications";
import { useMutation } from "@/components/shell/use-mutation";
import { cn } from "@/lib/ui/utils";
import { SHORT_NAME_MAX, suggestShortName } from "@/lib/domain/cost-center-short-name";
import type { CostCenter } from "@/lib/domain/types";

export function CostCentersClient({ costCenters }: { costCenters: CostCenter[] }) {
  return (
    <SettingsForm>
      <CostCentersTable costCenters={costCenters} />
    </SettingsForm>
  );
}

function CostCentersTable({ costCenters }: { costCenters: CostCenter[] }) {
  const t = useTranslations("admin.costCenters");
  const tCommon = useTranslations("common");
  const notify = useNotify();
  const confirm = useConfirm();
  const { pending, mutate } = useMutation();
  const controls = useTableControls();
  const toShortNames = useSettingsLinkClick("/admin/cost-centers/short-names");

  const tabs: ClientTabFilter<CostCenter> = [
    { value: "active", label: t("tab.active"), predicate: (c) => c.active },
    { value: "inactive", label: t("tab.inactive"), predicate: (c) => !c.active },
    { value: "all", label: t("tab.all") },
  ];

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ code: "", name: "" });
  // How many could be given a short name by the suggestion page (`short-names/`).
  const suggestable = useMemo(
    () =>
      costCenters.filter((cc) => !cc.shortName && suggestShortName(cc.name, cc.resultUnit)).length,
    [costCenters],
  );

  async function add() {
    const code = draft.code.trim().toUpperCase();
    const data = await mutate("/api/cost-centers", {
      key: "new",
      body: { code, name: draft.name.trim() },
      error: t("createFailed"),
      success: t("created", { code }),
    });
    if (!data) return;
    setDraft({ code: "", name: "" });
    setAdding(false);
  }

  // A name or short name typed in the table waits for the page's Spara (docs/settings.md).
  const edits = useDraftRows(costCenters);
  const shown = costCenters.map(edits.get);

  function setName(cc: CostCenter, raw: string) {
    const name = raw.trim();
    if (!name) {
      notify.error(t("nameRequired"));
      return false;
    }
    edits.set(cc.id, { name });
    return true;
  }

  // Any row, Fortnox ones included: the short name is this app's own, so the next sync leaves it alone.
  function setShortName(cc: CostCenter, raw: string) {
    edits.set(cc.id, { shortName: raw.trim() || null });
    return true;
  }

  useDraftPart({
    dirty: edits.dirty,
    save: async () => {
      for (const [id, change] of edits.changes) {
        if (change.name === undefined) continue;
        const ok = await mutate(`/api/cost-centers/${id}`, {
          method: "PATCH",
          body: { name: change.name },
          error: t("renameFailed"),
          refresh: false,
        });
        if (ok === null) return false;
      }
      const names = edits.changes
        .filter(([, change]) => change.shortName !== undefined)
        .map(([id, change]) => ({ id, shortName: change.shortName ?? null }));
      if (names.length === 0) return true;
      return (
        (await mutate("/api/cost-centers/short-names", {
          method: "PUT",
          body: { names },
          error: t("shortNameFailed"),
          refresh: false,
        })) !== null
      );
    },
    commit: edits.commit,
    reset: edits.reset,
  });

  async function setActive(cc: CostCenter, active: boolean) {
    await mutate(`/api/cost-centers/${cc.id}`, {
      key: `active-${cc.id}`,
      method: "PATCH",
      body: { active },
      error: t("updateFailed"),
      success: t(active ? "activated" : "deactivated", { code: cc.code }),
    });
  }

  async function remove(cc: CostCenter) {
    const ok = await confirm({
      title: t("deleteTitle", { code: cc.code }),
      message: t("deleteMessage"),
      confirmLabel: t("delete"),
      tone: "danger",
    });
    if (!ok) return;
    const data = await mutate<{ retired: boolean }>(`/api/cost-centers/${cc.id}`, {
      key: `delete-${cc.id}`,
      method: "DELETE",
      error: t("deleteFailed"),
    });
    if (!data) return;
    notify.success(t(data.retired ? "deactivated" : "deleted", { code: cc.code }));
  }

  const columns: Column<CostCenter>[] = [
    {
      key: "code",
      header: t("colCode"),
      value: (c) => c.code,
      sortable: true,
      searchable: true,
      mobile: "title",
      className: "w-40",
      // A phone's headline is the code and its name, the name editable in place as in the table.
      mobileCell: (c) => (
        <span className="flex min-w-0 items-center gap-2">
          <Tag className="shrink-0 font-mono font-semibold">{c.code}</Tag>
          <span className="min-w-0 truncate">
            <EditableText
              value={c.name}
              label={t("renameAria", { code: c.code })}
              disabled={c.source !== "LOCAL"}
              onSave={(v) => setName(c, v)}
            />
          </span>
        </span>
      ),
      cell: (c) => (
        <span className="inline-flex items-center gap-2">
          <Tag className="font-mono font-semibold">{c.code}</Tag>
          {c.source === "FORTNOX" && (
            <span title={t("fortnoxHint")} className="inline-flex">
              <IconFortnox className="size-4" />
              <span className="sr-only">Fortnox</span>
            </span>
          )}
        </span>
      ),
    },
    {
      key: "name",
      // In the headline on a phone (see the code).
      mobile: "hide",
      header: t("colName"),
      value: (c) => c.name,
      sortable: true,
      searchable: true,
      className: "font-medium",
      cell: (c) => (
        <EditableText
          value={c.name}
          label={t("renameAria", { code: c.code })}
          disabled={c.source !== "LOCAL"}
          onSave={(v) => setName(c, v)}
        />
      ),
    },
    {
      key: "shortName",
      // Not on a phone's row: a field squeezed into the second line read as "Inge". Kortnamn has its own page.
      mobile: "hide",
      header: <span title={t("shortNameHint")}>{t("colShortName")}</span>,
      value: (c) => c.shortName ?? "",
      sortable: true,
      searchable: true,
      cell: (c) => (
        <EditableText
          value={c.shortName ?? ""}
          label={t("editShortName", { code: c.code })}
          placeholder={t("shortNameNone")}
          maxLength={SHORT_NAME_MAX}
          onSave={(v) => setShortName(c, v)}
        />
      ),
    },
    {
      key: "resultUnit",
      mobile: "meta",
      mobileCell: (c) => c.resultUnit ?? t("noResultUnit"),
      header: t("colResultUnit"),
      value: (c) => c.resultUnit ?? "",
      sortable: true,
      searchable: true,
      cell: (c) =>
        c.resultUnit ? (
          <Tag>{c.resultUnit}</Tag>
        ) : (
          <span className="text-xs text-muted">{t("noResultUnit")}</span>
        ),
    },
    {
      key: "status",
      header: t("colStatus"),
      value: (c) => (c.active ? 1 : 0),
      sortable: true,
      mobile: "status",
      // Only the exception on a phone: "Aktiv" on every row said nothing.
      mobileCell: (c) => (c.active ? null : <Tag tone="warning">{t("inactive")}</Tag>),
      cell: (c) =>
        c.active ? (
          <span className="text-xs text-muted">{t("active")}</span>
        ) : (
          <Tag tone="warning">{t("inactive")}</Tag>
        ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      mobile: "actions",
      className: "w-14",
      cell: (c) =>
        c.source === "LOCAL" ? (
          <Menu
            label={t("rowActions", { code: c.code })}
            iconOnly
            variant="ghost"
            size="sm"
            loading={pending === `active-${c.id}` || pending === `delete-${c.id}`}
            icon={<IconDots className="size-4" />}
          >
            <MenuItem onClick={() => setActive(c, !c.active)}>
              <IconLock className="size-4 shrink-0 text-muted" />
              {t(c.active ? "deactivate" : "activate")}
            </MenuItem>
            <MenuItem onClick={() => remove(c)} className="text-danger hover:bg-danger-soft">
              <IconTrash className="size-4 shrink-0" />
              {t("delete")}
            </MenuItem>
          </Menu>
        ) : (
          <span
            title={t("fortnoxHint")}
            className="inline-flex size-8 items-center justify-center text-faint"
          >
            <IconLock className="size-4" />
            <span className="sr-only">{t("fortnoxHint")}</span>
          </span>
        ),
    },
  ];

  return (
    <SettingsCard>
      <ClientDataTable
        columns={columns}
        rows={shown}
        controls={controls}
        tabs={tabs}
        actionPanel={
          adding && (
            <FieldGroup
              label={t("codeAndName")}
              hint={t("newLocalSubtitle")}
              requirement="required"
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-40">
                  <Input
                    size="sm"
                    autoFocus
                    value={draft.code}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        code: e.target.value.toUpperCase(),
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") add();
                    }}
                    placeholder="SEX-ALKO"
                    aria-label={t("colCode")}
                    className="font-mono uppercase"
                  />
                </div>
                <div className="min-w-48 flex-1">
                  <Input
                    size="sm"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") add();
                    }}
                    placeholder={t("colName")}
                    aria-label={t("colName")}
                  />
                </div>
                <Button
                  size="sm"
                  loading={pending === "new"}
                  disabled={!draft.code.trim() || !draft.name.trim()}
                  onClick={add}
                >
                  <IconPlus className="size-4" />
                  {t("add")}
                </Button>
                <Button
                  iconOnly={tCommon("cancel")}
                  variant="secondary"
                  size="sm"
                  onClick={() => setAdding(false)}
                >
                  <IconX className="size-4" />
                </Button>
              </div>
            </FieldGroup>
          )
        }
        action={
          !adding && (
            <div className="flex flex-wrap items-center gap-2">
              {suggestable > 0 && (
                <ButtonLink
                  variant="secondary"
                  size="sm"
                  href="/admin/cost-centers/short-names"
                  onClick={toShortNames}
                >
                  <IconTag className="size-4" />
                  {t("suggestShort")}
                  <span className="tabular-nums text-muted">{suggestable}</span>
                </ButtonLink>
              )}
              <Button phoneIcon={t("newLocal")} size="sm" onClick={() => setAdding(true)}>
                <IconPlus className="size-4" />
              </Button>
            </div>
          )
        }
        searchPlaceholder={t("searchPlaceholder")}
        rowKey={(c) => c.id}
        rowClassName={(c) => cn(!c.active && "opacity-55")}
        empty={costCenters.length === 0 ? t("emptyNone") : t("emptyNoMatch")}
      />
    </SettingsCard>
  );
}
