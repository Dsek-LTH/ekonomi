"use client";

// Reading the first document of a new levfaktura (api/supplier-invoice-documents/[id]/scan), which is the invoice: read
// once it is first on the form, read before or not, as the utlägg form reads its first receipt. The steps are kept per document for
// the line over the form (components/receipt/reading-status.tsx), and the document read replaces the one listed, so
// its facts fill the form and its marks the panel.
import { useEffect, useRef, useState } from "react";
import { readSteps } from "@/lib/ui/read-steps";
import type { ReadStep, TimedStep } from "@/lib/receipt-read-steps";
import type { InboxDocument } from "@/lib/data/invoice-inbox";

type State = "loading" | "failed" | "read";

export function useDocumentScans(
  first: InboxDocument | undefined,
  onRead: (doc: InboxDocument) => void,
) {
  const [steps, setSteps] = useState<Record<string, TimedStep[]>>({});
  const [states, setStates] = useState<Record<string, State>>({});
  const asked = useRef(new Set<string>());
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });

  useEffect(() => {
    if (!first || asked.current.has(first.id)) return;
    const d = first;
    asked.current.add(d.id);
    setStates((s) => ({ ...s, [d.id]: "loading" }));
    const step = (st: ReadStep) =>
      setSteps((all) => ({
        ...all,
        [d.id]: [...(all[d.id] ?? []), { ...st, at: performance.now() }],
      }));
    void (async () => {
      try {
        const res = await fetch(`/api/supplier-invoice-documents/${d.id}/scan`, {
          method: "POST",
        });
        const row = await readSteps<InboxDocument | null>(res, step);
        setStates((s) => ({ ...s, [d.id]: "read" }));
        if (row) onReadRef.current(row);
      } catch {
        setStates((s) => ({ ...s, [d.id]: "failed" }));
      }
    })();
  }, [first]);

  return { steps, stateOf: (id: string): State | undefined => states[id] };
}
