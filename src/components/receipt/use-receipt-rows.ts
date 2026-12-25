"use client";

// What a receipt says, read as soon as it is attached (api/receipt-rows). Of several documents only the first is read:
// the rest are its card slip, its specification and the like, and would say the same again or something else. Putting
// another first reads that one instead.
//
// Its date and its amount: where the form's date and amount are printed on it is marked, so the reader sees that
// they agree with the receipt (`fieldMarks`), and pointing at the field picks its mark out. A form with no date or
// amount yet gets the receipt's (`onRead`), and the form decides when it replaces what is there.
//
// Its rows, once the utlägg is split in two or more fördelning rows: listed in the form under the
// fördelning (receipt-rows-list.tsx). Each receipt row is given to a fördelning row there, and a fördelning row with
// rows from the receipt has their sum as its amount, so a receipt with food for two committees is split by saying
// what each bought. On the receipt the rows are marked in the colour of the fördelning row they went to, and only
// shown: a click there belongs to the viewer (zoom, pan). Pointing at a row in the list or on the receipt picks it
// out in the other.
//
// The rows are read on our server (api/receipt-rows), from the file itself: a waiting file from this browser, a
// stored one through its own URL. Nothing about them is saved. What the picks did is the amounts they left.
//
// A levfaktura's documents are the same (invoices/new, invoices/[id]/allocate), with `lazy`: its facts and where they
// are printed come from its scan at triage (scan-marks.tsx), so its documents are read for their rows only, and only
// once it is split.
import { useEffect, useMemo, useRef, useState } from "react";
import { oreToSEK, sekToInput } from "@/lib/domain/money";
import { CHART_NEUTRAL, seriesColor } from "@/lib/ui/chart-colors";
import type { AllocationRow } from "@/components/allocation-editor";
import type { ViewerMark } from "@/components/receipt/receipt-viewer-impl";
import type { ReadReceipt } from "@/app/api/receipt-rows/route";
import type { ReadStep, TimedStep } from "@/lib/receipt-read-steps";

type Read = ReadReceipt | "loading" | "failed";

/** A form field the receipt is marked for. */
export type ReceiptField = "date" | "amount";

/** The colour of each form value found on the receipt, told apart. The form rings the field in the same one. */
const FOUND: Record<ReceiptField, string> = {
  date: "var(--color-blue)",
  amount: "var(--color-success)",
};

/** The colour of a fördelning row, by its place: the same on its row, its button in the list and the receipt. */
export function allocationColor(index: number): string {
  return seriesColor(index);
}

/** The colour of a row not given to any fördelning row yet. */
const UNPICKED = CHART_NEUTRAL;

/** A row's key: its document and its place among that document's rows. */
const keyOf = (src: string, i: number) => `${src}#${i}`;

/** A receipt row as the list shows it. */
export interface ListedReceiptRow {
  key: string;
  /** Which document it is on, from 0, for a heading when there are several. */
  doc: number;
  text: string;
  /** Öre, signed, with its moms. */
  amount: number;
  /** As printed without moms, when it was given moms. */
  net?: number;
  /** Its moms rate in per cent, null for a share of the invoice's moms. Left out with no moms put on. */
  rate?: number | null;
  /** The fördelning row it is given to, if any. */
  to: string | null;
}

export function useReceiptRows({
  files,
  allocations,
  setAllocations,
  date = "",
  amount = 0,
  onRead,
  lazy = false,
  kind = "receipt",
}: {
  files: readonly { src: string }[];
  allocations: AllocationRow[];
  setAllocations: (rows: AllocationRow[]) => void;
  /** The form's date, YYYY-MM-DD, or "" or a part of one. Left out, no date is marked. */
  date?: string;
  /** The form's amount in öre, a magnitude. 0 or left out for none. */
  amount?: number;
  /** Called with what the first document says once it is read, and again when another is put first. */
  onRead?: (read: ReadReceipt, src: string) => void;
  /** Read it only once the form is split: for its rows, and nothing else. */
  lazy?: boolean;
  /** An invoice's rows are mostly printed without moms, and are given theirs (lib/domain/invoice-vat.ts). */
  kind?: "receipt" | "invoice";
}) {
  const split = allocations.length >= 2;
  const [reads, setReads] = useState<Record<string, Read>>({});
  // Which fördelning row each receipt row is given to, by the receipt row's key. A fördelning row taken away takes its
  // picks with it: they are left out where they are read.
  const [allPicks, setPicks] = useState<Record<string, string>>({});
  // The receipt row pointed at, in the list or on the receipt.
  const [hovered, setHovered] = useState<string | null>(null);
  // The form field pointed at, or whose mark is.
  const [pointed, setPointed] = useState<ReceiptField | null>(null);
  // Each document's steps so far, for the reader to see where the reading is (reading-status.tsx).
  const [steps, setSteps] = useState<Record<string, TimedStep[]>>({});
  const src = files[0]?.src;
  const asked = useRef(new Set<string>());
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });

  useEffect(() => {
    if (!src || (lazy && !split) || asked.current.has(src)) return;
    asked.current.add(src);
    setReads((r) => ({ ...r, [src]: "loading" }));
    const step = (st: ReadStep) =>
      setSteps((all) => {
        const list = all[src] ?? [];
        const at = performance.now();
        // The upload's progress replaces itself: one line that counts up.
        const last = list.at(-1);
        const next =
          st.step === "upload" && last?.step === "upload"
            ? [...list.slice(0, -1), { ...st, at: last.at }]
            : [...list, { ...st, at }];
        return { ...all, [src]: next };
      });
    void (async () => {
      try {
        step({ step: "fetch" });
        const file = await (await fetch(src)).blob();
        const body = await readReceipt(file, step, kind);
        setReads((r) => ({ ...r, [src]: body }));
      } catch {
        setReads((r) => ({ ...r, [src]: "failed" }));
      }
    })();
  }, [src, lazy, split, kind]);

  /** A document's rows, once read. */
  const rowsOf = (src: string) => {
    const read = reads[src];
    return typeof read === "object" ? read.rows : undefined;
  };

  // Told of the first document, whether it was read just now or before it was put first.
  const told = useRef<string | undefined>(undefined);
  const firstRead = src ? reads[src] : undefined;
  useEffect(() => {
    if (!src || typeof firstRead !== "object" || told.current === src) return;
    told.current = src;
    onReadRef.current?.(firstRead, src);
  }, [src, firstRead]);

  const ids = allocations.map((a) => a.id).join(",");
  const picks = useMemo(() => {
    const alive = new Set(ids.split(","));
    // Nor do the rows of a document no longer first count.
    return Object.fromEntries(
      Object.entries(allPicks).filter(([key, id]) => alive.has(id) && key.startsWith(`${src}#`)),
    );
  }, [allPicks, ids, src]);

  const indexOf = new Map(allocations.map((a, i) => [a.id, i]));

  /** The amount of each receipt row, by its key. */
  const amountOf = useMemo(() => {
    const out = new Map<string, number>();
    for (const [src, read] of Object.entries(reads)) {
      if (typeof read === "object") read.rows.forEach((r, i) => out.set(keyOf(src, i), r.amount));
    }
    return out;
  }, [reads]);

  /**
   * Give receipt rows to a fördelning row, or take them back with `to` null. The fördelning rows the change touched
   * get the sum of what they now hold. One left with none keeps its amount.
   */
  function assign(keys: readonly string[], to: string | null) {
    const next = { ...picks };
    const touched = new Set<string>();
    for (const key of keys) {
      const before = next[key];
      if (before) touched.add(before);
      if (to) {
        next[key] = to;
        touched.add(to);
      } else delete next[key];
    }
    setPicks(next);
    const sum = new Map<string, number>();
    for (const [k, id] of Object.entries(next)) {
      sum.set(id, (sum.get(id) ?? 0) + (amountOf.get(k) ?? 0));
    }
    setAllocations(
      allocations.map((a) =>
        touched.has(a.id) && sum.has(a.id)
          ? { ...a, amount: sekToInput(oreToSEK(Math.abs(sum.get(a.id)!))) }
          : a,
      ),
    );
  }

  /** The rows for the list, in the order of the receipt. */
  const listed: ListedReceiptRow[] = files.slice(0, 1).flatMap(({ src }, doc) => {
    const list = split ? rowsOf(src) : undefined;
    if (!list) return [];
    return list.map((r, i) => {
      const key = keyOf(src, i);
      return {
        key,
        doc,
        text: r.text,
        amount: r.amount,
        ...(r.net != null ? { net: r.net, rate: r.rate ?? null } : {}),
        to: picks[key] ?? null,
      };
    });
  });

  /** Where the form's date and amount are printed on a document: every place, since a total is often printed twice. */
  const fieldMarksFor = (src: string): ViewerMark[] => {
    const read = reads[src];
    if (typeof read !== "object") return [];
    const found = [
      ...read.dates
        .filter((d) => d.value === date)
        .map((d, i) => ({ field: "date" as const, i, mark: d.mark })),
      ...(amount
        ? read.amounts
            .filter((a) => Math.abs(a.value) === amount)
            .map((a, i) => ({ field: "amount" as const, i, mark: a.mark }))
        : []),
    ];
    return found.map(({ field, i, mark }) => ({
      key: `${field}#${i}`,
      ...mark,
      color: FOUND[field],
      strong: pointed === field,
      onHover: (over: boolean) => setPointed((p) => (over ? field : p === field ? null : p)),
    }));
  };

  /** Whether the form's date or amount is printed on the document read. */
  const foundOnReceipt = (field: ReceiptField) =>
    src != null && fieldMarksFor(src).some((m) => m.key.startsWith(`${field}#`));

  /** The marks for a document, by its src: its date and amount where they agree with the form, and while the utlägg
   *  is split every row, coloured by the fördelning row it is given to. */
  const marksFor = (of: string): ViewerMark[] =>
    of === src ? [...fieldMarksFor(of), ...rowMarksFor(of)] : [];

  const rowMarksFor = (src: string): ViewerMark[] => {
    const list = split ? rowsOf(src) : undefined;
    if (!list) return [];
    return list.flatMap((r, i) => {
      if (!r.mark) return [];
      const key = keyOf(src, i);
      const to = picks[key];
      const at = to == null ? undefined : indexOf.get(to);
      return [
        {
          key,
          ...r.mark,
          color: at == null ? UNPICKED : allocationColor(at),
          strong: hovered === key,
          onHover: (over: boolean) => setHovered((h) => (over ? key : h === key ? null : h)),
        },
      ];
    });
  };

  const reading = split && firstRead === "loading";
  const failed = split && firstRead === "failed";

  return {
    steps,
    readState: (src: string) => {
      const r = reads[src];
      return r === "loading" || r === "failed" ? r : r ? "read" : undefined;
    },
    split,
    listed,
    assign,
    marksFor,
    hovered,
    setHovered,
    reading,
    failed,
    pointed,
    setPointed,
    foundOnReceipt,
  };
}

/**
 * A receipt through api/receipt-rows, each step told as it comes. By XMLHttpRequest, not fetch, for the upload's
 * progress, and its text read as it grows for the steps streamed back.
 */
function readReceipt(
  file: Blob,
  onStep: (step: ReadStep) => void,
  kind: "receipt" | "invoice",
): Promise<ReadReceipt> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", kind === "invoice" ? "/api/receipt-rows?kind=invoice" : "/api/receipt-rows");
    let seen = 0;
    let result: ReadReceipt | null = null;
    let failed = false;
    const take = () => {
      const text = xhr.responseText;
      let nl: number;
      while ((nl = text.indexOf("\n", seen)) >= 0) {
        const line = text.slice(seen, nl).trim();
        seen = nl + 1;
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as { result?: ReadReceipt; error?: string } | ReadStep;
          if ("result" in msg && msg.result) result = msg.result;
          else if ("error" in msg && msg.error) failed = true;
          else if ("step" in msg) onStep(msg);
        } catch {
          failed = true;
        }
      }
    };
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onStep({ step: "upload", sent: e.loaded, total: e.total });
    };
    xhr.onprogress = take;
    xhr.onload = () => {
      take();
      if (xhr.status >= 200 && xhr.status < 300 && result && !failed) resolve(result);
      else reject(new Error(String(xhr.status)));
    };
    xhr.onerror = () => reject(new Error("network"));
    const form = new FormData();
    form.append("file", file);
    onStep({ step: "upload", sent: 0, total: file.size });
    xhr.send(form);
  });
}
