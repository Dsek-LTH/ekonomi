/**
 * A sheet kept in the browser, with its day. The day and the note belong to what is typed on the sheet, so one with
 * nothing on it that was left on an earlier day starts over on `today`. Otherwise the next count or delivery would be
 * booked on the day of the last visit.
 */
export function onItsDay<T extends { occurredAt: string; note: string; openedOn?: string }>(
  draft: T,
  today: string,
  untouched: boolean,
): T {
  if (!untouched || draft.openedOn === today) return draft;
  return { ...draft, occurredAt: today, note: "", openedOn: today };
}
