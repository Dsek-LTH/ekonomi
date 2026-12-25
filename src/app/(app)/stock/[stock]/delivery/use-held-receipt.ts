"use client";

// The receipt read onto a delivery sheet: sent to our own server to be read (api/stock/receipt), and kept so that it
// survives a reload, as the sheet's draft does. The file is in IndexedDB (lib/ui/kept-file.ts, a photo is too big for
// localStorage), what was read and chosen in localStorage beside the draft. Kept for a day, then let go.
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { ReadReceipt } from "@/app/api/stock/receipt/route";
import { useNotify } from "@/components/shell/notifications";
import { useStock } from "@/components/stock/stock-context";
import type { ReadStep, TimedStep } from "@/lib/receipt-read-steps";
import { displayableFile } from "@/lib/ui/heic";
import { dropKeptFiles, keepFile, readKeptFiles } from "@/lib/ui/kept-file";
import { readSteps } from "@/lib/ui/read-steps";
import type { HeldReceipt } from "./draft";

export function useHeldReceipt(draftKey: string) {
  const t = useTranslations("stock");
  const tErr = useTranslations("errors");
  const notify = useNotify();
  const { stock } = useStock();
  const [receipt, setReceipt] = useState<HeldReceipt | null>(null);
  const [reading, setReading] = useState(false);
  // How the reading went, step by step, for the line over the sheet (components/receipt/reading-status.tsx).
  const [readLog, setReadLog] = useState<{
    steps: TimedStep[];
    state: "loading" | "failed" | "read";
  }>();

  const keptKey = `${draftKey}:receipt`;
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    void (async () => {
      let kept: { read: ReadReceipt; chosen: string[] } | null = null;
      try {
        kept = JSON.parse(localStorage.getItem(keptKey) ?? "null");
      } catch {
        kept = null;
      }
      if (!kept?.read || !Array.isArray(kept.chosen)) return;
      const file = (await readKeptFiles(draftKey))[0]?.file;
      if (!file) {
        localStorage.removeItem(keptKey);
        return;
      }
      const shown = await displayableFile(file);
      setReceipt(
        (now) =>
          now ?? { read: kept.read, url: URL.createObjectURL(shown), file, chosen: kept.chosen },
      );
    })();
  }, [draftKey, keptKey]);
  // What was chosen changes line by line: written each time, so a reload comes back to the same choices.
  useEffect(() => {
    if (!receipt) return;
    try {
      localStorage.setItem(keptKey, JSON.stringify({ read: receipt.read, chosen: receipt.chosen }));
    } catch {
      // Full or refused: the cost is reading the receipt again after a reload.
    }
  }, [receipt, keptKey]);

  function forget() {
    if (receipt) URL.revokeObjectURL(receipt.url);
    setReceipt(null);
    localStorage.removeItem(keptKey);
    void dropKeptFiles(draftKey);
  }

  /** Keep a receipt that was read, after the one before it is let go (`forget`). */
  async function hold(read: ReadReceipt, file: File, chosen: string[]) {
    // Shown as a JPEG when it is an iPhone HEIC, which only Safari draws. The original is what is read and what the
    // utlägg gets: the server makes its own JPEG from it, at full size.
    const shown = await displayableFile(file);
    setReceipt({ read, url: URL.createObjectURL(shown), file, chosen });
    // The drop comes first, so that the old one's clearing cannot land after this is kept.
    void dropKeptFiles(draftKey).then(() => keepFile(draftKey, "receipt", file));
  }

  /** Send a file to be read, and hand on what was read. A file that could not be read is said, and goes no further. */
  async function read(file: File, onRead: (read: ReadReceipt) => Promise<void>) {
    const form = new FormData();
    form.append("file", file);
    setReading(true);
    setReadLog({
      steps: [{ step: "upload", sent: 0, total: file.size, at: performance.now() }],
      state: "loading",
    });
    const step = (st: ReadStep) =>
      setReadLog((l) => l && { ...l, steps: [...l.steps, { ...st, at: performance.now() }] });
    try {
      let got: ReadReceipt;
      try {
        const res = await fetch(`/api/stock/receipt?stock=${stock}`, {
          method: "POST",
          body: form,
        });
        // Refused before it was read (too large, no access): the usual error answer, not a stream.
        if (!res.headers.get("content-type")?.startsWith("application/x-ndjson")) {
          const code = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
          throw new Error(code ?? "failed");
        }
        // The server has the file: the first step says sent, the rest come as it reads.
        setReadLog(
          (l) =>
            l && {
              ...l,
              steps: l.steps.map((st) => (st.step === "upload" ? { ...st, sent: st.total } : st)),
            },
        );
        got = await readSteps<ReadReceipt>(res, step);
      } catch (e) {
        const code = e instanceof Error ? e.message : "failed";
        setReadLog((l) => l && { ...l, state: "failed" });
        notify.error(tErr.has(code) ? tErr(code) : t("receipt.failed"));
        return;
      }
      setReadLog((l) => l && { ...l, state: "read" });
      await onRead(got);
    } finally {
      setReading(false);
    }
  }

  return { receipt, setReceipt, reading, readLog, read, hold, forget };
}
