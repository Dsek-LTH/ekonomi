// Shared by /api/gmail/connect and /callback: the nonce cookie, the settings page the callback ends on, and the
// address Google sends the person back to.
import { serverEnv } from "@/lib/server/env";

export const STATE_COOKIE = "gmail_oauth_state";
export const RETURN_TO = "/admin/email";

export const redirectUri = () => `${serverEnv("APP_URL")}/api/gmail/callback`;
