"use client";

// How the reading of a form's documents went (lib/receipt-read-steps.ts), in one line over the form: the step under
// way while it reads, then how long it took and what it found. Opened, every step of every document, each with what
// it found and how long it took, the one under way with a spinner and its time counting. The utlägg form reads its
// receipts (components/receipt/use-receipt-rows.ts), the levfaktura form its invoice (invoices/new).
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { PlainButton } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { IconAlert, IconCheck, IconChevronDown } from "@/components/ui/icons";
import { cn } from "@/lib/ui/utils";
import { oreToSEK } from "@/lib/domain/money";
import { formatDate, formatSEK } from "@/lib/ui/format";
import type { TimedStep } from "@/lib/receipt-read-steps";

export interface ReadingDoc {
  src: string;
  steps: TimedStep[];
  state: "loading" | "failed" | "read" | undefined;
  /** The document's name, shown over its steps when there are several. */
  label?: string;
}

export function ReadingStatus({
  docs,
  kind,
  found,
}: {
  docs: ReadingDoc[];
  /** What is read, for the line: "Kvittot läst", "Fakturan läst". */
  kind: "receipt" | "invoice";
  /** What the reading found, said after how long it took ("Beloppet finns på kvittot"). */
  found?: string | null;
}) {
  const t = useTranslations("receipt.read");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const shown = docs.filter((d) => d.state && d.steps.length > 0);
  const failedDoc = (d: ReadingDoc) =>
    d.state === "failed" || d.steps.some((s) => s.step === "ocrFailed");
  const reading = shown.some((d) => d.state === "loading");
  const failed = !reading && shown.length > 0 && shown.every(failedDoc);

  // The step under way counts up while it runs.
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!reading) return;
    const id = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(id);
  }, [reading]);

  if (shown.length === 0) return null;

  const seconds = (ms: number) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
      ms / 1000,
    );
  const size = (bytes: number) =>
    bytes < 1024 * 1024
      ? t("kb", { n: Math.max(1, Math.round(bytes / 1024)) })
      : t("mb", {
          n: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
            bytes / 1024 / 1024,
          ),
        });
  // From the first step of any document to the last: how long the reader waited.
  const first = Math.min(...shown.map((d) => d.steps[0]!.at));
  const total = Math.max(...shown.map((d) => d.steps.at(-1)!.at)) - first;

  const text = (s: TimedStep): string => {
    const page = "page" in s && s.of > 1 ? t("onPage", { page: s.page, of: s.of }) : "";
    switch (s.step) {
      case "fetch":
        return t("fetch");
      case "upload":
        return s.sent >= s.total
          ? t("uploaded", { size: size(s.total) })
          : t("upload", {
              percent: s.total ? Math.round((s.sent / s.total) * 100) : 0,
              sent: size(s.sent),
              size: size(s.total),
            });
      case "received":
        return t("received", { size: size(s.bytes), kind: s.kind });
      case "textLayer":
        return t("textLayer");
      case "textLayerFound":
        return t(s.hidden ? "textLayerScanned" : "textLayerFound", {
          lines: s.lines,
          words: s.words,
        });
      case "textLayerNone":
        return t("textLayerNone");
      case "prepare":
        return t("prepare");
      case "prepared":
        return t("prepared", { size: size(s.bytes) });
      case "ocrSend":
        return t("ocrSend", { size: size(s.bytes) });
      case "ocrDecoded":
        return t("ocrDecoded", { width: s.width, height: s.height });
      case "ocrPages":
        return t(s.count === s.read ? "ocrPages" : "ocrPagesSome", {
          count: s.count,
          read: s.read,
        });
      case "ocrRender":
        return t("ocrRender", { page: s.page, of: s.of });
      case "ocrQueued":
        return t("ocrQueued") + page;
      case "ocrRead":
        return t("ocrRead") + page;
      case "ocrFound":
        return (
          t("ocrFound", { boxes: s.boxes, words: s.words }) +
          (s.sure == null ? "" : t("ocrSure", { percent: Math.round(s.sure * 100) }))
        );
      case "ocrTurn":
        return t("ocrTurn") + page;
      case "ocrPaper":
        return s.dropped ? t("ocrPaper", { count: s.dropped }) : t("ocrPaperNone");
      case "ocrLines":
        return t("ocrLines", { lines: s.lines }) + page;
      case "ocrDone":
        return t("ocrDone", { lines: s.lines, words: s.words });
      case "ocrFailed":
        return t(`ocrFailed.${s.reason}`);
      case "lines":
        return t("lines", { lines: s.lines, pages: s.pages });
      case "rows":
        return t("rows");
      case "rowsFound":
        return s.rows
          ? t("rowsFound", { rows: s.rows, sum: formatSEK(oreToSEK(Math.abs(s.sum))) })
          : t("rowsNone");
      case "vat":
        return t("vat");
      case "vatAdded":
        return s.vat ? t("vatAdded", { vat: formatSEK(oreToSEK(Math.abs(s.vat))) }) : t("vatNone");
      case "values":
        return t("values");
      case "valuesFound": {
        const found = t("valuesFound", { dates: s.dates, amounts: s.amounts });
        const read = [
          s.date && t("valuesDate", { date: formatDate(s.date, locale) }),
          s.amount != null &&
            t("valuesAmount", { amount: formatSEK(oreToSEK(Math.abs(s.amount))) }),
        ].filter(Boolean);
        return read.length ? `${found}. ${read.join(", ")}` : found;
      }
      case "products":
        return t("products");
      case "productsMatched":
        return s.lines
          ? t("productsMatched", { matched: s.matched, lines: s.lines })
          : t("productsNone");
      case "secondReading":
        return t("secondReading");
      case "fieldsFound":
        return t("fieldsFound", { fields: s.fields, source: s.source });
      case "supplierFound":
        return s.name
          ? t(s.known ? "supplierKnown" : "supplierPrinted", { name: s.name })
          : t("supplierNone");
      case "done":
        return t("done");
    }
  };

  // One line: the step under way while reading (the first document still being read), else how it went.
  const current = shown.find((d) => d.state === "loading");
  const summary = reading
    ? `${current?.label ? `${current.label}: ` : ""}${text(current!.steps.at(-1)!)}`
    : failed
      ? t("summaryFailed", { kind })
      : [t("summary", { seconds: seconds(total), kind }), found].filter(Boolean).join(". ");

  return (
    <div className="text-sm">
      <PlainButton
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex max-w-full items-center gap-2 text-muted hover:text-foreground"
      >
        {reading ? (
          <Spinner size="sm" />
        ) : failed ? (
          <IconAlert className="size-4 shrink-0 text-warning" />
        ) : (
          <IconCheck className="size-4 shrink-0 text-success" />
        )}
        <span className="truncate">{summary}</span>
        <IconChevronDown
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
        />
      </PlainButton>

      {open && (
        <div className="mt-2 space-y-3 text-xs" aria-live="polite">
          {shown.map((d) => (
            <div key={d.src}>
              {d.label && <p className="mb-1 font-medium text-muted">{d.label}</p>}
              <ol className="ml-2 space-y-0.5 border-l border-border pl-3">
                {d.steps.map((s, i) => {
                  const next = d.steps[i + 1];
                  const under = !next && d.state === "loading";
                  const took = Math.max(0, (next ? next.at : under ? now : s.at) - s.at);
                  const bad = s.step === "ocrFailed";
                  return (
                    <li key={i} className="flex items-baseline gap-2">
                      <span className="flex w-3.5 shrink-0 justify-center self-center">
                        {under ? (
                          <Spinner size="sm" />
                        ) : bad ? (
                          <IconAlert className="size-3 text-warning" />
                        ) : (
                          <IconCheck className="size-3 text-success" />
                        )}
                      </span>
                      <span
                        className={cn("min-w-0 flex-1", under ? "text-foreground" : "text-muted")}
                      >
                        {text(s)}
                      </span>
                      <span className="shrink-0 tabular-nums text-faint">
                        {next || under ? t("seconds", { seconds: seconds(took) }) : ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
