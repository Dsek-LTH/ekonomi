"use client";

// Signing out leaves nothing unsent behind, since the computer may be shared: the booking screens' drafts
// (components/shell/use-local-draft.ts), the new-utlägg, stock and board drafts (./use-local-draft.ts) and the files
// picked for them (./kept-file.ts).
import { signOut } from "next-auth/react";
import { dropAllKeptFiles } from "./kept-file";

/** `draft:` is the booking screens, the others the plain drafts. A new draft key has to start with one of them. */
const DRAFT_PREFIXES = ["draft:", "utlagg:new-expense:", "stock:", "board:"];

export const isDraftKey = (key: string) => DRAFT_PREFIXES.some((p) => key.startsWith(p));

/** Never fails: a browser without storage has nothing kept. */
async function clearDrafts(): Promise<void> {
  try {
    const store = window.localStorage;
    for (const key of Object.keys(store)) if (isDraftKey(key)) store.removeItem(key);
  } catch {
    // No storage: nothing to clear.
  }
  await dropAllKeptFiles();
}

/** Sign out, with nothing unsent left behind. */
export function leaveComputer(): void {
  void clearDrafts().finally(() => signOut({ callbackUrl: "/login" }));
}
