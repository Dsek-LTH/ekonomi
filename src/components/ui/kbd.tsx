"use client";

import { useSyncExternalStore } from "react";

/** Whether this is an Apple device, where the shortcut key is ⌘ rather than Ctrl. */
function useApple(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => /Mac|iPhone|iPad/.test(navigator.userAgent),
    () => true,
  );
}

/** A keyboard shortcut as a key cap: `k` with ⌘ on an Apple device and Ctrl elsewhere. */
export function Kbd({ k }: { k: string }) {
  const apple = useApple();
  const label = apple ? `⌘${k}` : `Ctrl+${k}`;
  return (
    <kbd className="inline-flex h-6 items-center rounded-control border border-border-control bg-surface px-1.5 font-sans text-xs font-medium text-muted">
      {label}
    </kbd>
  );
}
