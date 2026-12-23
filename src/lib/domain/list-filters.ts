// The utlägg and levfaktura lists' dropdowns share one `picks` list in the URL (SelectFilters in
// components/ui/data-table.tsx), so each value carries the prefix of its dropdown: "kst:SKT01", "konto:4010",
// "proj:12". The server strips them with picksWith (lib/data/list-query.ts).
export const LIST_FILTER = {
  costCenter: "kst:",
  account: "konto:",
  project: "proj:",
} as const;

export interface FilterOption {
  value: string;
  label: string;
}

/** What a list's Kostnadsställe, Konto and Projekt dropdowns offer. An empty one is left out of the panel. */
export interface ListFilterOptions {
  costCenters: FilterOption[];
  /** Only for a reader who sees every kontering (the Alla scope). */
  accounts: FilterOption[];
  projects: FilterOption[];
}
