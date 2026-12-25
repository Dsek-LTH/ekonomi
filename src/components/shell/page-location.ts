"use client";

// The address of the page on screen. The settings open over a page and take the address while they are open (`@modal`),
// but the page stays behind them: read off the address, it lost its section's tabs, moved up and showed its list's
// filters at their defaults.
import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const inSettings = (path: string) => path === "/admin" || path.startsWith("/admin/");

/** `value`, or while `held` what it last was before. */
function useHeld<T>(value: T, held: boolean, initial: T): T {
  const [kept, setKept] = useState(held ? initial : value);
  if (!held && kept !== value) setKept(value);
  return held ? kept : value;
}

/** The path of the page, for the frame around it. Settings opened directly lie over Översikt (settings-bounce.tsx). */
export function usePagePathname(): string {
  const pathname = usePathname();
  return useHeld(pathname, inSettings(pathname), "/dashboard");
}

/** The path and parameters of the page this is on, for a list that keeps its state in the address. One in the settings
 *  themselves was there from the start under their address, and follows it. */
export function useOwnLocation() {
  const pathname = usePathname();
  const params = useSearchParams();
  const [within] = useState(() => inSettings(pathname));
  const held = !within && inSettings(pathname);
  return {
    pathname: useHeld(pathname, held, pathname),
    params: useHeld(params, held, params),
  };
}
