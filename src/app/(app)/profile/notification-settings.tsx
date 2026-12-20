"use client";

// Which emails this member gets. One box per kind, saved as ticked. The weekly digest cannot be switched off, so it is not here.
// Grouped by whom a kind reaches (lib/domain/notifications.ts AUDIENCE): what happens to your own utlägg and purchases,
// what comes to you to attest, and the treasury's bookkeeping. Two columns within a group, so a long one stays short.

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useMutation } from "@/components/shell/use-mutation";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import type { NotificationKind } from "@/lib/domain/types";
import { AUDIENCE, type NotificationAudience } from "@/lib/domain/notifications";

type Group = "own" | "attest" | "bookkeeping";
const GROUP_OF: Record<NotificationAudience, Group> = {
  everyone: "own",
  cardHolders: "own",
  attesters: "attest",
  bookkeepers: "bookkeeping",
};
const GROUPS: Group[] = ["own", "attest", "bookkeeping"];

export function NotificationSettings({
  initial,
}: {
  initial: { kind: NotificationKind; enabled: boolean }[];
}) {
  const t = useTranslations("profile.notifications");
  const { mutate } = useMutation();
  const [on, setOn] = useState(() => new Map(initial.map((n) => [n.kind, n.enabled])));

  const toggle = async (kind: NotificationKind) => {
    const enabled = !on.get(kind);
    setOn((prev) => new Map(prev).set(kind, enabled));
    const ok = await mutate("/api/profile/notifications", {
      key: kind,
      method: "PUT",
      body: { kind, enabled },
      error: t("saveFailed"),
      refresh: false,
    });
    // Put the box back the way the server has it.
    if (ok === null) setOn((prev) => new Map(prev).set(kind, !enabled));
  };

  return (
    <Card>
      <CardHeader title={t("title")} />
      <CardBody className="space-y-5">
        {GROUPS.map((g) => {
          const kinds = initial.filter(({ kind }) => GROUP_OF[AUDIENCE[kind]] === g);
          if (kinds.length === 0) return null;
          return (
            <section key={g}>
              <h3 className="text-xs font-medium text-muted">{t(`group.${g}`)}</h3>
              <div className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {kinds.map(({ kind }) => (
                  <Checkbox
                    key={kind}
                    checked={!!on.get(kind)}
                    onChange={() => toggle(kind)}
                    label={t(`kind.${kind}`)}
                    className="flex w-full items-start gap-3"
                  >
                    {/* One line each, the description on hover: thirteen of them two lines tall made the page. */}
                    <span className="text-sm" title={t(`hint.${kind}`)}>
                      {t(`kind.${kind}`)}
                    </span>
                  </Checkbox>
                ))}
              </div>
            </section>
          );
        })}
        <p className="border-t border-border pt-3 text-xs text-muted">{t("digestNote")}</p>
      </CardBody>
    </Card>
  );
}
