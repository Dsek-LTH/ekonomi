import { getTranslations } from "next-intl/server";
import { PageShell } from "@/components/page-shell";
import { requirePage } from "@/lib/server/current-user";
import { canAccessSettings } from "@/lib/domain/permissions";
import { getGroups } from "@/lib/data/authority";
import { GroupsClient } from "./groups-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("groups");

export default async function AdminGroupsPage() {
  await requirePage(canAccessSettings);
  const [t, groups] = await Promise.all([getTranslations("admin.groups"), getGroups()]);

  return (
    <PageShell title={t("title")}>
      <GroupsClient groups={groups} />
    </PageShell>
  );
}
