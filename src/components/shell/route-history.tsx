"use client";

import { useCallback, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { useHistoryGo, useProgressRouter } from "./route-progress";
import { routePath } from "@/lib/ui/routes";

interface NavigationEntryLike {
  url: string | null;
  index: number;
}
interface NavigationLike {
  canGoBack: boolean;
  currentEntry: NavigationEntryLike | null;
  entries(): NavigationEntryLike[];
}

function navigationApi(): NavigationLike | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { navigation?: NavigationLike }).navigation ?? null;
}

let movedSinceLoad = false;
let firstUrl: string | null = null;

function canGoBackInApp(): boolean {
  const nav = navigationApi();
  if (nav) return nav.canGoBack;
  return movedSinceLoad;
}

/** Whether the history entry right behind this one is `path`. False without the Navigation API. */
function parentIsBehind(path: string): boolean {
  const nav = navigationApi();
  const current = nav?.currentEntry;
  if (!nav || !current) return false;
  const url = nav.entries()[current.index - 1]?.url;
  return Boolean(url) && routePath(new URL(url!).pathname) === path;
}

let refreshOnArrival = false;

export function RouteHistoryRecorder() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const url = search ? `${pathname}?${search}` : pathname;
  const router = useProgressRouter();

  useEffect(() => {
    if (firstUrl === null) firstUrl = url;
    else if (url !== firstUrl) movedSinceLoad = true;
    if (!refreshOnArrival) return;
    refreshOnArrival = false;
    router.refresh();
  }, [url, router]);

  return null;
}

/**
 * Go up to `parent`: the one way back in the app, for the back arrow and for every finished step (a saved kontering,
 * a deleted utlägg). Back in history when the parent is the entry right behind, which keeps its tab and scroll,
 * otherwise in place of this page. Either way nothing spent is left in the history for Back to land in, and the
 * parent is fetched again on arrival, since this page may have changed what it shows.
 *
 * "Up" is the page's parent, never wherever you came from: a record opened from Översikt goes up to its list (the
 * browser's own Back still returns to Översikt). Without the Navigation API (no history to read) it always replaces.
 */
export function useGoUp(): (parent: string) => void {
  const router = useProgressRouter();
  const go = useHistoryGo();
  return useCallback(
    (parent: string) => {
      if (parentIsBehind(routePath(parent))) {
        refreshOnArrival = true;
        go(1);
      } else {
        router.replace(parent);
      }
    },
    [router, go],
  );
}

/**
 * How many history entries in a row, counting this one, lie under `root`: the steps Back takes to leave it. Null
 * when the entries behind cannot be read (no Navigation API), or when nothing outside `root` is behind them.
 */
function stepsOutOf(root: string): number | null {
  const nav = navigationApi();
  const current = nav?.currentEntry;
  if (!nav || !current) return null;
  const entries = nav.entries();
  const under = (url: string | null) => {
    if (!url) return false;
    const path = new URL(url).pathname;
    return path === root || path.startsWith(`${root}/`);
  };
  let steps = 1;
  while (current.index - steps >= 0 && under(entries[current.index - steps]?.url ?? null)) steps++;
  return current.index - steps >= 0 ? steps : null;
}

/**
 * Closing an overlay (the settings), which is not going up: back to the page it opened over, past every page opened
 * inside the overlay (a user, then a role), or `fallback` when it was opened directly. Without the Navigation API the
 * entries behind cannot be read, so it goes back one step.
 */
export function useCloseOverlay(
  root: string,
  fallback: string,
): { href: string; close: () => void } {
  const router = useProgressRouter();
  const go = useHistoryGo();
  const close = useCallback(() => {
    const steps = stepsOutOf(root);
    if (steps !== null) go(steps);
    else if (navigationApi()) router.replace(fallback);
    else if (canGoBackInApp()) router.back();
    else router.push(fallback);
  }, [router, go, root, fallback]);
  return { href: fallback, close };
}
