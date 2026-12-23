"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { SelectFilter } from "@/components/ui/data-table";
import type { ListFilterOptions } from "@/lib/domain/list-filters";

/** The utlägg and levfaktura lists' dropdowns. Konto and Projekt are the voucher's, under a heading of their own as in
 *  Fortnox's search. A dropdown with nothing to offer is left out. */
export function useListFilters(options: ListFilterOptions): SelectFilter[] {
  const t = useTranslations("common.listFilter");
  return useMemo(
    () =>
      [
        { label: t("costCenter"), options: options.costCenters },
        { label: t("account"), options: options.accounts, group: t("kontering") },
        { label: t("project"), options: options.projects, group: t("kontering") },
      ].filter((f) => f.options.length > 0),
    [t, options],
  );
}
