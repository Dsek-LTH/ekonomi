// Disconnect Fortnox.
import { canAccessSettings } from "@/lib/domain/permissions";
import { disconnect } from "@/lib/fortnox";
import { gate } from "@/lib/api/guard";

export async function DELETE() {
  const g = await gate(canAccessSettings, "auth.adminDisconnectFortnox");
  if (!g.ok) return g.res;

  await disconnect();
  return new Response(null, { status: 204 });
}
