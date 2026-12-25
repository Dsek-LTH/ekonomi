"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { SettingsCard, SettingsGroup } from "@/components/settings/settings-card";
import { SettingsForm, useDraft, useDraftPart } from "@/components/settings/settings-draft";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoHint } from "@/components/ui/info-hint";
import { SidebarItem, SidebarPanel } from "@/components/ui/sidebar-list";
import { useConfirm } from "@/components/confirm-dialog";
import { useMutation } from "@/components/shell/use-mutation";
import { CAPABILITIES, ROLES } from "@/lib/domain/permissions";
import type { RoleAuthority } from "@/lib/data/authority";
import type { Capability, Role } from "@/lib/domain/types";

/** A permission that reaches this many members is asked about first. */
const MANY = 25;

const AREA_OF: Record<Capability, Area> = {
  ADMIN: "expenses",
  ATTEST_VIEW: "expenses",
  EXPENSE_DEADLINE_WAIVE: "expenses",
  SEND_REMINDERS: "expenses",
  MEMBER_SCORE_VIEW: "expenses",
  BOOKKEEPING: "bookkeeping",
  BOOKKEEPING_VIEW: "bookkeeping",
  AUDIT_REVIEW: "bookkeeping",
  FORTNOX_LOGIN: "bookkeeping",
  EXPORT_UNDO: "bookkeeping",
  INVOICE_TRIAGE: "bookkeeping",
  REVIEW_OWN_BOOKING: "bookkeeping",
  BUDGET_VIEW: "budget",
  BUDGET_COMMENT: "budget",
  BUDGET_LOCK: "budget",
  BUDGET_CHANGE_LOCKED: "budget",
  ALCOHOL_STOCK_VIEW: "stock",
  ALCOHOL_STOCK_MANAGE: "stock",
  CAFE_STOCK_VIEW: "stock",
  CAFE_STOCK_MANAGE: "stock",
  BOARD_TAB: "stock",
  SETTINGS: "settings",
  GRANT_ACCESS: "settings",
};
const AREAS = ["expenses", "bookkeeping", "budget", "stock", "settings"] as const;
type Area = (typeof AREAS)[number];

type Props = RoleAuthority & {
  viewerRoles: Role[];
  /** The role to show first (`?role=`, from a group's menu on Grupper). */
  initialRole?: Role;
};

// What each role may do. Which groups give the roles is Grupper's.
export function RolesClient(props: Props) {
  return (
    <SettingsForm>
      <RoleCapabilities {...props} />
    </SettingsForm>
  );
}

function RoleCapabilities({ roleCapabilities, roleHolders, viewerRoles, initialRole }: Props) {
  const t = useTranslations("admin.roles");
  const tRole = useTranslations("common.role");
  const tCap = useTranslations("common.capability");
  const confirm = useConfirm();
  const { mutate } = useMutation();
  const [role, setRole] = useState<Role>(initialRole ?? ROLES[0]);

  // What each role may do, as a draft until the page's Spara. The lockout check runs then, per role.
  const base = useMemo(
    () =>
      Object.fromEntries(
        ROLES.map((r) => [
          r,
          CAPABILITIES.filter((c) =>
            roleCapabilities.some((held) => held.role === r && held.capability === c),
          ),
        ]),
      ) as Record<Role, Capability[]>,
    [roleCapabilities],
  );
  const draft = useDraft(base);
  const capsOf = (role: Role) => draft.value[role];

  useDraftPart({
    dirty: draft.dirty,
    save: async () => {
      for (const [r, capabilities] of Object.entries(draft.changes)) {
        const ok = await mutate("/api/authority/capabilities", {
          method: "PUT",
          body: { role: r, capabilities },
          error: t("saveFailed"),
          refresh: false,
        });
        if (ok === null) return false;
      }
      return true;
    },
    commit: draft.commit,
    reset: draft.reset,
  });

  async function toggleCapability(role: Role, capability: Capability) {
    const on = capsOf(role).includes(capability);
    const next = on ? capsOf(role).filter((c) => c !== capability) : [...capsOf(role), capability];

    const holders = roleHolders[role] ?? 0;
    if (!on && holders >= MANY) {
      const ok = await confirm({
        title: t("confirmWideTitle"),
        message: t("confirmWideBody", {
          capability: tCap(capability),
          role: tRole(role),
          count: holders,
        }),
        confirmLabel: t("confirmWideAction"),
      });
      if (!ok) return;
    }
    if (on && viewerRoles.includes(role)) {
      const ok = await confirm({
        title: t("confirmOwnTitle"),
        message: t("confirmOwnBody", { capability: tCap(capability), role: tRole(role) }),
        confirmLabel: t("confirmOwnAction"),
        tone: "danger",
      });
      if (!ok) return;
    }

    draft.set(role, next);
  }

  // Role first: one role's capabilities in a single column, so the screen fits a phone and keeps fitting as
  // roles are added. The roles are a column beside it from lg, and a bar opening a list below that.
  const holderLabel = (role: Role) => t("holderCount", { count: roleHolders[role] ?? 0 });

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <SidebarPanel
        bar={
          <>
            <span className="font-medium">{tRole(role)}</span>
            <span className="text-muted"> - {holderLabel(role)}</span>
          </>
        }
        sheetLabel={t("pickRole")}
      >
        {ROLES.map((r) => (
          <SidebarItem key={r} active={r === role} onClick={() => setRole(r)}>
            <span className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate font-medium">{tRole(r)}</span>
              <span className="shrink-0 text-xs text-muted tabular-nums">
                {t("capabilityCount", { count: capsOf(r).length })}
              </span>
            </span>
            <span className="block text-xs text-muted">{holderLabel(r)}</span>
          </SidebarItem>
        ))}
      </SidebarPanel>

      <SettingsCard
        className="min-w-0 flex-1"
        title={tRole(role)}
        action={<span className="text-xs text-muted">{holderLabel(role)}</span>}
      >
        {AREAS.map((area) => (
          <SettingsGroup key={area} title={t(`area.${area}`)}>
            {CAPABILITIES.filter((c) => AREA_OF[c] === area).map((capability) => (
              <li
                key={capability}
                className="flex items-center gap-3 border-b border-border px-inset py-2 last:border-0"
              >
                <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-sm">
                  {tCap(capability)}
                  <InfoHint label={tCap(capability)}>{tCap(`${capability}_hint`)}</InfoHint>
                </span>
                <Checkbox
                  checked={capsOf(role).includes(capability)}
                  onChange={() => void toggleCapability(role, capability)}
                  label={`${tCap(capability)} - ${tRole(role)}`}
                />
              </li>
            ))}
          </SettingsGroup>
        ))}
      </SettingsCard>
    </div>
  );
}
