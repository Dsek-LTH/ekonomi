// Shared by /api/gmail/connect and /callback: the nonce cookie, the settings page the callback ends on, and the
// address Google sends the person back to.
import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/server/env";

export const STATE_COOKIE = "gmail_oauth_state";
const RETURN_TO = "/admin/email";

export const redirectUri = () => `${serverEnv("APP_URL")}/api/gmail/callback`;

/** Back to Settings > E-post with how the login went. */
export function back(params: Record<string, string>): NextResponse {
  return new NextResponse(null, {
    status: 307,
    headers: { Location: `${RETURN_TO}?${new URLSearchParams(params)}` },
  });
}
