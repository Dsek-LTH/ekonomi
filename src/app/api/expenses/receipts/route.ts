// Every receipt of the utlägg the list shows, as one zip: "Alla" filtered to what the reader wants (Systembolaget,
// say), every page of it. Or, with `ids`, of the rows ticked on the list. For whoever may see all utlägg. Files are read from MinIO one at a time and streamed, so
// the archive is never held in memory.
import { gate } from "@/lib/api/guard";
import { today } from "@/lib/domain/date";
import { canViewBookkeeping } from "@/lib/domain/permissions";
import { getExpenseReceiptsForList } from "@/lib/data/expenses";
import { parseListQuery, type SearchParams } from "@/lib/data/list-query";
import { fiscalYearWhere, getFiscalYear } from "@/lib/server/fiscal-year";
import { getObjectBuffer } from "@/lib/server/storage";
import { zipStream, type ZipEntry } from "@/lib/server/zip";
import { expenseDefaultTab } from "@/app/(app)/expenses/scope";

/** Utlägg per archive. A note in the archive says when there were more, so a cut is never silent. */
const LIMIT = 1000;
/** Ticked rows come from one page of the list, which never holds more than this. */
const MAX_IDS = 200;

/** A name every file system takes: no path separators or characters Windows refuses, and not too long. */
const safe = (s: string): string =>
  s
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

export async function GET(req: Request) {
  const g = await gate(canViewBookkeeping, "auth.denied");
  if (!g.ok) return g.res;

  // The list's own query, read the way the page reads it, so the archive is exactly the rows on screen. Ticked rows
  // were picked from the screen already, so for them the tab and the search are not applied again: every tab, no text.
  const params: SearchParams = Object.fromEntries(new URL(req.url).searchParams);
  const ids =
    typeof params.ids === "string" && params.ids
      ? params.ids.split(",").slice(0, MAX_IDS)
      : undefined;
  const query = ids
    ? parseListQuery({ tab: "all" }, { defaultTab: "all" })
    : parseListQuery(params, { defaultTab: expenseDefaultTab("all") });
  const fiscal = await getFiscalYear();
  const { expenses, truncated } = await getExpenseReceiptsForList(g.actor, { kind: "all" }, query, {
    during: fiscal ? fiscalYearWhere(fiscal) : undefined,
    limit: LIMIT,
    ids,
  });

  // One folder per utlägg, named by its reference (or that it is a draft) and title; its documents numbered in
  // the order the panel shows them.
  const files = expenses.flatMap((e) => {
    const folder = safe(`${e.reference ?? `utkast-${e.id.slice(-6)}`} ${e.title}`);
    return e.receipts.map((r, i) => ({ ...r, path: `${folder}/${i + 1} ${safe(r.filename)}` }));
  });
  const missing: string[] = [];
  const encoder = new TextEncoder();
  let at = 0;
  let noted = false;

  async function next(): Promise<ZipEntry | null> {
    while (at < files.length) {
      const f = files[at++];
      try {
        const { bytes } = await getObjectBuffer(f.objectKey);
        return { name: f.path, bytes };
      } catch (e) {
        // Left out and named in the note below: one lost file must not cost the whole download.
        console.error(`[receipts zip] ${f.id}: ${f.objectKey} could not be read`, e);
        missing.push(f.path);
      }
    }
    if (!noted && (truncated || missing.length > 0)) {
      noted = true;
      const lines = [
        ...(truncated
          ? [`Bara de första ${LIMIT} utläggen är med. Smalna av sökningen för att få resten.`, ""]
          : []),
        ...(missing.length > 0 ? ["Kunde inte läsas och saknas här:", ...missing] : []),
      ];
      return { name: "LÄS MIG.txt", bytes: encoder.encode(lines.join("\n") + "\n") };
    }
    return null;
  }

  const day = today();
  return new Response(zipStream(next), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="kvitton-${day}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}
