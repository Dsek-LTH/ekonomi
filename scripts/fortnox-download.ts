// Reading from Fortnox for the dataset scripts (invoice-dataset.ts, receipt-dataset.ts): within its rate limit, and
// patient with it, since a run is thousands of requests.

const API = "https://api.fortnox.se/3";

// Fortnox allows 25 requests in 5 seconds per token. A little under it.
const GAP_MS = 230;
let last = 0;
async function pace() {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
}

/** One request. Too many (429) or Fortnox failing (5xx) is tried again, longer apart each time. */
export async function get(token: string, path: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    await pace();
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
      continue;
    }
    return res;
  }
}

export async function json<T>(token: string, path: string): Promise<T> {
  const res = await get(token, path);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body as T;
}

const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/heic": "heic",
  "image/tiff": "tif",
};

/** What a file is, by its first bytes: Fortnox's content type is not always set. Then by its type, then its name. */
export function extOf(bytes: Uint8Array, type: string | null, name: string): string {
  if (bytes[0] === 0x25 && bytes[1] === 0x50) return "pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  const byType = type && EXT[type.split(";")[0]!.trim()];
  if (byType) return byType;
  return name.split(".").pop()?.toLowerCase() || "bin";
}
