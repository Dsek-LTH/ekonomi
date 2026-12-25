// Fortnox OAuth2 redirect target for both flows: verifies the state nonce, exchanges the code, then
// replaces the service connection or starts a personal bookkeeping session (mode in the state cookie).
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { gate } from "@/lib/api/guard";
import {
  exchangeCode,
  getCompanyInfo,
  getConnection,
  getMe,
  getServiceToken,
  saveConnection,
  saveUserSession,
  FortnoxError,
} from "@/lib/fortnox";
import { STATE_COOKIE, authorityFor, decodeState } from "@/lib/fortnox/oauth-state";

function back(path: string, params: Record<string, string>): NextResponse {
  const url = new URL(path, "http://relative.invalid");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextResponse(null, {
    status: 307,
    headers: { Location: `${url.pathname}${url.search}${url.hash}` },
  });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  const jar = await cookies();
  const state = decodeState(jar.get(STATE_COOKIE)?.value);
  jar.delete(STATE_COOKIE);

  const returnTo = state?.returnTo ?? "/expenses?scope=all";

  if (error) {
    // Fortnox gives the reason in `error_description`; the banner only has room for the code, so log it.
    console.warn(
      `[fortnox] ${state?.mode ?? "unknown"} login refused: ${error}`,
      url.searchParams.get("error_description") ?? "(no description)",
    );
    return back(returnTo, { fortnox: "error", reason: error });
  }
  if (!code || !stateParam || !state || stateParam !== state.nonce) {
    return back(returnTo, { fortnox: "error", reason: "invalid_state" });
  }

  // Re-check authority: the cookie proves the flow started with us, not that the finisher still has the right.
  const g = await gate(authorityFor(state.mode).can);
  if (!g.ok) return back(returnTo, { fortnox: "error", reason: "forbidden" });
  const user = g.actor;

  try {
    const token = await exchangeCode(code);

    if (state.mode === "service") {
      const company = await getCompanyInfo(token.access_token).catch(() => ({
        name: null,
        orgNumber: null,
      }));
      await saveConnection(token, {
        connectedById: user.id,
        companyName: company.name,
        orgNumber: company.orgNumber,
      });
      return back(returnTo, { fortnox: "connected" });
    }

    // Personal login: refuse unless it is the same Fortnox company as the service connection, or vouchers could land in the wrong books.
    const conn = await getConnection();
    if (!conn) {
      return back(returnTo, { fortnox: "error", reason: "no_service_connection" });
    }
    const company = await getCompanyInfo(token.access_token);
    // The connection's number is missing when it could not be read as it was made. Then it is asked for now. Still not
    // knowing either one is a refusal, not a pass.
    const ours =
      conn.orgNumber ??
      (await getCompanyInfo(await getServiceToken()).catch(() => null))?.orgNumber;
    if (!ours || !company.orgNumber) {
      return back(returnTo, { fortnox: "error", reason: "unknown_company" });
    }
    if (ours !== company.orgNumber) {
      return back(returnTo, { fortnox: "error", reason: "wrong_company" });
    }

    const me = await getMe(token.access_token);
    await saveUserSession(user.id, token, {
      fortnoxUserName: me.name,
      fortnoxUserEmail: me.email,
    });
    return back(returnTo, { fortnox: "logged_in" });
  } catch (e) {
    const reason = e instanceof FortnoxError ? e.message : "token_exchange_failed";
    return back(returnTo, { fortnox: "error", reason });
  }
}
