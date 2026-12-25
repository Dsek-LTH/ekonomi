import { getTranslations } from "next-intl/server";
import { PageShell } from "@/components/page-shell";
import { requirePage } from "@/lib/server/current-user";
import { canAccessSettings, ROLES } from "@/lib/domain/permissions";
import { getRoleAuthority } from "@/lib/data/authority";
import { RolesClient } from "./roles-client";
import { titled } from "@/lib/server/page-title";

export const generateMetadata = titled("roles");

export default async function AdminRolesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePage(canAccessSettings);
  const [t, authority, query] = await Promise.all([
    getTranslations("admin.roles"),
    getRoleAuthority(),
    searchParams,
  ]);

  return (
    <PageShell title={t("title")}>
      <RolesClient
        {...authority}
        viewerRoles={user.roles}
        initialRole={ROLES.find((r) => r === query.role)}
      />
    </PageShell>
  );
}
