// Answer with a file from storage, streamed through the app so the route decides who may read it.
import "server-only";

import { fail } from "@/lib/api/guard";
import { getObjectStream, isMissingObject } from "@/lib/server/storage";

/** `log` opens the log lines and names the row. `missing` and `unavailable` are the error codes sent. */
export async function serveStored(
  key: string,
  filename: string,
  { log, missing, unavailable }: { log: string; missing: string; unavailable: string },
): Promise<Response> {
  // Told apart on purpose: storage down is an outage, a missing object is a lost verifikat
  // someone must know about.
  let obj;
  try {
    obj = await getObjectStream(key);
  } catch (e) {
    if (isMissingObject(e)) {
      console.error(`${log}: object ${key} is gone`, e);
      return fail(404, missing);
    }
    console.error(`${log}: storage unreachable`, e);
    return fail(503, unavailable);
  }
  const headers = new Headers({
    "Content-Type": obj.contentType,
    "Cache-Control": "private, max-age=0, no-store",
    "Content-Disposition": `inline; filename="${encodeURIComponent(filename)}"`,
  });
  if (obj.contentLength != null) headers.set("Content-Length", String(obj.contentLength));
  return new Response(obj.body, { headers });
}
