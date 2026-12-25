// GET /api/gmail/connect: start the one-time Google login as the inkorg mailbox. The nonce rides in an
// httpOnly cookie and goes to Google as `state`.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "crypto";
import { authorizeUrl, gmailConfig } from "@/lib/server/gmail";
import { canAccessSettings } from "@/lib/domain/permissions";
import { gate } from "@/lib/api/guard";
import { STATE_COOKIE, back, redirectUri } from "../oauth";

export async function GET() {
  // The mailbox is read for the whole section, so connecting it is a settings matter, the same as the Fortnox
  // service connection.
  const g = await gate(canAccessSettings);
  // Opened as a page, so a refusal goes back to one with its reason, as the callback's do.
  if (!g.ok) return back({ gmail: "error", reason: "forbidden" });
  const c = gmailConfig();
  if (!c) return back({ gmail: "error", reason: "unconfigured" });

  const nonce = randomBytes(16).toString("hex");
  (await cookies()).set(STATE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return NextResponse.redirect(authorizeUrl(c, nonce, redirectUri()));
}
