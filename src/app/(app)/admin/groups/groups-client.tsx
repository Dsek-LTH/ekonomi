"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { SettingsCard } from "@/components/settings/settings-card";
import {
  SettingsForm,
  useDraftPart,
  useDraftRows,
  useSettingsLeave,
} from "@/components/settings/settings-draft";
import { Button } from "@/components/ui/button";
import { CancelButton } from "@/components/ui/cancel-button";
import { ClientDataTable, type ClientTabFilter } from "@/components/ui/client-data-table";
import { Combobox, MultiCombobox } from "@/components/ui/combobox";
import { type Column } from "@/components/ui/data-table";
import { IconDots, IconLink, IconPlus, IconShield, IconTrash } from "@/components/ui/icons";
import { Tag } from "@/components/ui/status-pill";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { useProgressRouter } from "@/components/shell/route-progress";
import { useConfirm } from "@/components/confirm-dialog";
import { useNotify } from "@/components/shell/notifications";
import { useMutation } from "@/components/shell/use-mutation";
import { useTableControls } from "@/lib/data/use-list-query";
import { GRANTABLE_ROLES } from "@/lib/domain/permissions";
import { isSectionGroup } from "@/lib/domain/group-name";
import type { GroupRow } from "@/lib/data/authority";
import type { Role } from "@/lib/domain/types";

/** A change that reaches this many members is asked about first. */
const MANY = 25;

const grants = (g: GroupRow) => g.roles.length > 0;

/** What /api/authority/groups answers: how many members the change reaches. */
type Affected = { affected: number };

// Which Authentik groups give which role. A result unit's groups are set on the unit, a place's on the place.
export function GroupsClient({ groups }: { groups: GroupRow[] }) {
  return (
    <SettingsForm>
      <GroupsTable groups={groups} />
    </SettingsForm>
  );
}

function GroupsTable({ groups }: { groups: GroupRow[] }) {
  const t = useTranslations("admin.groups");
  const tRole = useTranslations("common.role");
  const notify = useNotify();
  const confirm = useConfirm();
  const router = useProgressRouter();
  const leave = useSettingsLeave();
  const { pending, mutate } = useMutation();
  const controls = useTableControls();

  // RESULTATANSVARIG comes with a result unit and is set on the unit; ORDINARIE is everyone's.
  const roleOptions = GRANTABLE_ROLES.map((r) => ({ value: r, label: tRole(r) }));

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<{ group: string; roles: Role[] }>({ group: "", roles: [] });

  const candidates = useMemo(
    () =>
      groups
        .filter((g) => !grants(g))
        .sort((a, b) => b.holders - a.holders)
        .map((g) => ({
          value: g.group,
          label: `${g.group} (${t("holderCount", { count: g.holders })})`,
          short: g.group,
        })),
    [groups, t],
  );

  const mapped = groups.filter(grants);
  const tabs: ClientTabFilter<GroupRow> = [
    { value: "mapped", label: t("filter.mapped"), badge: mapped.length, predicate: grants },
    {
      value: "silent",
      label: t("filter.silent"),
      badge: mapped.filter((g) => g.holders === 0).length,
      predicate: (g) => grants(g) && g.holders === 0,
    },
    { value: "all", label: t("filter.all"), badge: groups.length },
  ];

  // A group's roles wait for the page's Spara. Linking a new group and removing one happen at once.
  const rows = useMemo(() => groups.map((g) => ({ ...g, id: g.group })), [groups]);
  const edits = useDraftRows(rows);
  const shown = rows.map(edits.get);

  /** A change that reaches many members is asked about first. */
  const agreed = async (group: string, count: number) =>
    count < MANY ||
    Boolean(
      await confirm({
        title: t("confirmManyTitle"),
        message: t("confirmManyBody", { group, count }),
        confirmLabel: t("confirmManyAction"),
      }),
    );

  async function saveGroup(row: GroupRow, roles: Role[]) {
    // Asked once per group, when it is first changed.
    const first = !edits.changes.some(([id]) => id === row.group);
    if (first && !(await agreed(row.group, row.holders))) return;
    edits.set(row.group, { roles });
  }

  useDraftPart({
    dirty: edits.dirty,
    save: async () => {
      let affected = 0;
      for (const [group, change] of edits.changes) {
        const data = await mutate<Affected>("/api/authority/groups", {
          method: "PUT",
          body: { group, roles: change.roles },
          error: t("saveFailed"),
          refresh: false,
        });
        if (!data) return false;
        affected += data.affected;
      }
      if (affected > 0) notify.success(t("savedAffecting", { count: affected }));
      return true;
    },
    commit: edits.commit,
    reset: edits.reset,
  });

  function saved({ affected }: Affected) {
    notify.success(affected > 0 ? t("savedAffecting", { count: affected }) : t("saved"));
  }

  async function put(group: string, holders: number, roles: Role[]) {
    if (!(await agreed(group, holders))) return false;
    const data = await mutate<Affected>("/api/authority/groups", {
      key: `group-${group}`,
      method: "PUT",
      body: { group, roles },
      error: t("saveFailed"),
    });
    if (!data) return false;
    saved(data);
    return true;
  }

  async function link() {
    const group = draft.group.trim().toLowerCase();
    if (!group) return;
    if (!isSectionGroup(group)) {
      notify.error(t("outsideSection", { group }));
      return;
    }
    if (mapped.some((g) => g.group === group)) {
      notify.error(t("groupExists", { group }));
      return;
    }
    const holders = groups.find((g) => g.group === group)?.holders ?? 0;
    if (await put(group, holders, draft.roles)) {
      setDraft({ group: "", roles: [] });
      setAdding(false);
    }
  }

  async function removeGroup(row: GroupRow) {
    const ok = await confirm({
      title: t("removeGroupTitle"),
      message: t("removeGroupBody", { group: row.group, count: row.holders }),
      confirmLabel: t("removeGroupAction"),
      tone: "danger",
    });
    if (!ok) return;
    const data = await mutate<Affected>("/api/authority/groups", {
      key: `group-${row.group}`,
      method: "DELETE",
      body: { group: row.group },
      error: t("saveFailed"),
    });
    if (!data) return;
    saved(data);
  }

  const columns: Column<GroupRow>[] = [
    {
      key: "group",
      header: t("colGroup"),
      value: (g) => g.group,
      sortable: true,
      searchable: true,
      mobile: "title",
      cell: (g) => (
        <span className="flex flex-wrap items-center gap-2">
          <code className="font-mono text-sm">{g.group}</code>
          {grants(g) && g.holders === 0 && <Tag tone="warning">{t("probablyTypo")}</Tag>}
        </span>
      ),
    },
    {
      key: "holders",
      mobile: "hide",
      header: t("colHolders"),
      value: (g) => g.holders,
      sortable: true,
      align: "right",
      className: "w-24 tabular-nums",
      cell: (g) => (g.holders > 0 ? g.holders : <span className="text-muted">0</span>),
    },
    {
      key: "roles",
      mobile: "meta",
      mobileCell: (g) => g.roles.map((r) => tRole(r)).join(", "),
      header: t("colRoles"),
      value: (g) => g.roles.map((r) => tRole(r)).join(" "),
      searchable: true,
      cell: (g) => (
        <MultiCombobox
          values={g.roles}
          onChange={(v) => void saveGroup(g, v as Role[])}
          options={roleOptions}
          placeholder={t("noRoles")}
          aria-label={t("rolesFor", { group: g.group })}
          className="w-full sm:w-52"
        />
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      mobile: "actions",
      className: "w-14",
      cell: (g) =>
        grants(g) && (
          <Menu
            label={t("actionsFor", { group: g.group })}
            icon={<IconDots className="size-4" />}
            variant="ghost"
            iconOnly
            align="end"
            disabled={pending === `group-${g.group}`}
          >
            {/* What the group's roles allow is the next page's question. */}
            {g.roles.map((r) => (
              <MenuItem key={r} onClick={() => leave(() => router.push(`/admin/roles?role=${r}`))}>
                <IconShield className="size-4" />
                {t("showRole", { role: tRole(r) })}
              </MenuItem>
            ))}
            {g.roles.length > 0 && <MenuSeparator />}
            <MenuItem danger onClick={() => void removeGroup(g)}>
              <IconTrash className="size-4" />
              {t("removeGroupAction")}
            </MenuItem>
          </Menu>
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
        searchPlaceholder={t("searchPlaceholder")}
        rowKey={(g) => g.group}
        empty={groups.length === 0 ? t("noGroups") : t("noMatches")}
        action={
          !adding && (
            <Button phoneIcon={t("addGroup")} onClick={() => setAdding(true)}>
              <IconPlus className="size-4" />
            </Button>
          )
        }
        compactAction
        actionPanel={
          adding && (
            <div className="flex flex-wrap items-center gap-2">
              <Combobox
                className="w-full sm:w-72"
                options={
                  draft.group && !candidates.some((c) => c.value === draft.group)
                    ? [
                        {
                          value: draft.group,
                          label: draft.group,
                          short: draft.group,
                        },
                        ...candidates,
                      ]
                    : candidates
                }
                value={draft.group}
                onChange={(group) => setDraft({ ...draft, group })}
                onCreate={(group) => setDraft({ ...draft, group: group.trim().toLowerCase() })}
                createLabel={(text) => t("useGroup", { group: text })}
                placeholder={t("pickGroup")}
                searchPlaceholder={t("searchGroups")}
                aria-label={t("addGroupLabel")}
              />
              <MultiCombobox
                values={draft.roles}
                onChange={(v) => setDraft({ ...draft, roles: v as Role[] })}
                options={roleOptions}
                placeholder={t("noRoles")}
                aria-label={t("colRoles")}
                className="w-full sm:w-48"
              />
              <Button
                loading={pending === `group-${draft.group}`}
                disabled={!draft.group || draft.roles.length === 0}
                onClick={link}
              >
                <IconLink className="size-4" />
                {t("link")}
              </Button>
              <CancelButton onClick={() => setAdding(false)} />
            </div>
          )
        }
      />
    </SettingsCard>
  );
}
