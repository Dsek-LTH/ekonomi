// State carried across a Fortnox OAuth round trip, and who may start one. Shared by
// /api/fortnox/connect and /callback (not a route export, so neither route is imported as a library).
import { NextResponse } from "next/server";
import { canAccessSettings, canLogInToFortnox } from "@/lib/domain/permissions";
import type { FortnoxAuthMode } from "@/lib/fortnox";

export const STATE_COOKIE = "fortnox_oauth_state";

/** Mode, anti-CSRF nonce and return path ride in one httpOnly cookie; only the nonce goes to Fortnox as `state`. */
interface OAuthState {
  nonce: string;
  mode: FortnoxAuthMode;
  returnTo: string;
}

/** The page a login came from, or the utlägg list. Only a path of ours: this ends up in a redirect. */
export const ownPath = (path: unknown): string =>
  typeof path === "string" && path.startsWith("/") && !path.startsWith("//")
    ? path
    : "/expenses?scope=all";

/** Back to a page of ours with how the login went, for FortnoxAuthResult (components/shell) to say. */
export function backTo(path: string, params: Record<string, string>): NextResponse {
  const url = new URL(path, "http://relative.invalid");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextResponse(null, {
    status: 307,
    headers: { Location: `${url.pathname}${url.search}${url.hash}` },
  });
}

export function encodeState(state: OAuthState): string {
  return JSON.stringify(state);
}

export function decodeState(raw: string | undefined): OAuthState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OAuthState>;
    if (typeof parsed.nonce !== "string") return null;
    const mode = parsed.mode === "user" ? "user" : "service";
    return { nonce: parsed.nonce, mode, returnTo: ownPath(parsed.returnTo) };
  } catch {
    return null;
  }
}

// Who may start which flow. The service connection is org-wide, so it is a settings matter;
// a personal login affects only its owner. The callback re-checks the same rule.
export const mayStart = (mode: FortnoxAuthMode) =>
  mode === "service" ? canAccessSettings : canLogInToFortnox;
