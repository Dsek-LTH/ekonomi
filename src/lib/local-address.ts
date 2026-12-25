// Whether an address is this computer's own. The seed deletes what it finds, so it asks before it starts.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLocalAddress(url: string | undefined): boolean {
  if (!url || !URL.canParse(url)) return false;
  const { hostname, searchParams } = new URL(url);
  // Postgres lets `?host=` override the host in front of it.
  return LOCAL_HOSTS.has(hostname) && !searchParams.has("host");
}
