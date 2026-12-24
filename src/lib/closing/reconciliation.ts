export type ReconciliationState = "open" | "changed" | "done";

/** Whether an account's mark still holds: the balance must be the one it was marked at. */
export function reconciliationState(
  mark: { balance: number | null } | null,
  closing: number,
): ReconciliationState {
  if (!mark) return "open";
  return mark.balance !== null && mark.balance !== closing ? "changed" : "done";
}
