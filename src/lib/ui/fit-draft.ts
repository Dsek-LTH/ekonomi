const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const kindOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "list" : typeof v);

/**
 * A stored draft made to fit the form as it is now. A draft can be from before a deploy that changed the form: a field
 * it lacks, or holds as something else, keeps what the form has.
 */
export function fitDraft<T>(current: T, kept: unknown): T {
  if (!isRecord(current) || !isRecord(kept)) {
    return kindOf(current) === kindOf(kept) ? (kept as T) : current;
  }
  const out: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(kept)) {
    const now = current[key];
    if (now == null || value === null || kindOf(now) === kindOf(value)) out[key] = value;
  }
  return out as T;
}
