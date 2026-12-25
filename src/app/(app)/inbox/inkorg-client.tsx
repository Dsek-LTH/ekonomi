"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PageShell } from "@/components/page-shell";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconInvoice, IconUpload } from "@/components/ui/icons";
import { ClientDataTable } from "@/components/ui/client-data-table";
import type { Column } from "@/components/ui/data-table";
import { useTableControls } from "@/lib/data/use-list-query";
import { ReceiptPanelFooter, ReceiptPanelSource } from "@/components/receipt/receipt-panel";
import { useConfirm } from "@/components/confirm-dialog";
import { useMutation } from "@/components/shell/use-mutation";
import { useNotify } from "@/components/shell/notifications";
import { useProgressRouter } from "@/components/shell/route-progress";
import { cn } from "@/lib/ui/utils";
import { useFormat } from "@/lib/ui/use-format";
import { LABEL } from "@/components/record-card";
import type { InboxDocument } from "@/lib/data/invoice-inbox";
import type { InboxHealth } from "@/lib/data/supplier-invoices";

export function InkorgClient({
  documents,
  initialId = null,
  health,
  triage,
  canConnectMailbox,
}: {
  documents: InboxDocument[];
  initialId?: string | null;
  health: InboxHealth | null;
  triage: boolean;
  canConnectMailbox: boolean;
}) {
  const t = useTranslations("invoices.inkorg");
  // The document open in the panel, opened by a click on its row. Page state, not the URL.
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const selected = documents.find((d) => d.id === selectedId) ?? null;
  const upload = useUpload(selectedId, setSelectedId);
  const remover = useMutation();
  const confirm = useConfirm();

  async function remove(d: InboxDocument) {
    const ok = await confirm({
      title: t("delete"),
      message: t("deleteConfirm", { name: d.filename }),
      confirmLabel: t("delete"),
      tone: "danger",
    });
    if (!ok) return;
    const res = await remover.mutate(`/api/supplier-invoice-documents/${d.id}`, {
      key: d.id,
      method: "DELETE",
      success: t("deleted"),
    });
    if (res && d.id === selectedId) setSelectedId(null);
  }

  return (
    <PageShell title={t("title")}>
      <ReceiptPanelSource
        onClose={() => setSelectedId(null)}
        // In the document's tools at the top, beside download: what is done to the file, not the next step.
        remove={
          selected?.can.canDelete
            ? {
                label: t("delete"),
                busy: remover.pending === selected.id,
                run: () => void remove(selected),
              }
            : undefined
        }
        documents={
          selected
            ? [
                {
                  src: `/api/supplier-invoice-documents/${selected.id}`,
                  mimeType: selected.mimeType,
                  filename: selected.filename,
                },
              ]
            : []
        }
      />
      {selected && (
        <ReceiptPanelFooter>
          <DocumentBar document={selected} />
        </ReceiptPanelFooter>
      )}
      <DocumentTable
        documents={documents}
        selectedId={selectedId}
        onSelect={setSelectedId}
        // On the list's own toolbar, as Ny faktura is. The panel is only there for a document opened from the list, so
        // files are added from here.
        action={triage && <UploadButton onFile={(f) => void upload.send(f)} busy={upload.busy} />}
      />

      {health?.enabled && <Mailbox health={health} canConnect={canConnectMailbox} />}
    </PageShell>
  );
}

function useUpload(selectedId: string | null, select: (id: string) => void) {
  const t = useTranslations("invoices.inkorg");
  const notify = useNotify();
  const router = useProgressRouter();
  const m = useMutation();
  const [count, setCount] = useState(0);
  // Read when the upload lands, so a second file in the drop does not open over the first.
  const open = useRef(selectedId);
  useEffect(() => {
    open.current = selectedId;
  }, [selectedId]);
  async function send(file: File) {
    setCount((c) => c + 1);
    const form = new FormData();
    form.append("file", file);
    const created = await m.mutate<{ id: string }>("/api/supplier-invoice-documents", {
      body: form,
      key: file.name,
      refresh: false,
    });
    setCount((c) => c - 1);
    if (!created) return;
    notify.success(t("uploaded", { name: file.name }));
    if (open.current === null) {
      open.current = created.id;
      select(created.id);
    }
    router.refresh();
  }
  return { send, busy: count > 0 };
}

function DocumentBar({ document: d }: { document: InboxDocument }) {
  const tNew = useTranslations("invoices.new");
  return (
    <div className="flex items-center justify-end gap-2 px-4 py-3">
      {/* The invoice is made on its own page, as an utlägg is, with this document on it and what was read filled in. */}
      {d.can.canAssign && (
        <ButtonLink href={`/invoices/new?document=${d.id}`} className="shrink-0 whitespace-nowrap">
          <IconInvoice className="size-4" />
          {tNew("createFrom")}
        </ButtonLink>
      )}
    </div>
  );
}

/** Pick files to add to the Inkorg. */
function UploadButton({ onFile, busy }: { onFile: (file: File) => void; busy: boolean }) {
  const t = useTranslations("invoices.inkorg");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      <Button loading={busy} onClick={() => input.current?.click()}>
        <IconUpload className="size-4" />
        {t("pick")}
      </Button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          for (const file of Array.from(e.target.files ?? [])) onFile(file);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/**
 * The mailbox, under the queue: one quiet line when it is not being read (with the way to fix it for those who can),
 * and the mail it refused in the last 30 days, often invoices sent from private addresses.
 */
function Mailbox({ health, canConnect }: { health: InboxHealth; canConnect: boolean }) {
  const t = useTranslations("invoices.mailbox");
  const { dateTime } = useFormat();
  const rejected = health.rejected;
  const down = !health.connected || Boolean(health.lastError);
  return (
    <Card>
      <div className="space-y-2 px-inset py-3 text-sm">
        {down && (
          <p className="flex items-start gap-2 text-xs">
            <span
              aria-hidden
              className={cn(
                "mt-1 size-2 shrink-0 rounded-full",
                health.connected ? "bg-warning" : "bg-danger",
              )}
            />
            <span className="min-w-0">
              {health.connected
                ? t("failingShort", { error: health.lastError ?? "" })
                : t("notConnectedShort", { address: health.address ?? "" })}{" "}
              {canConnect ? (
                <Link href="/admin/email" className="font-medium link">
                  {t("connect")}
                </Link>
              ) : (
                <span className="text-muted">{t("askAdminShort")}</span>
              )}
            </span>
          </p>
        )}
        <h2 className={LABEL}>{t("title")}</h2>
        {rejected.length === 0 ? (
          <p className="text-xs text-muted">{t("noneRejected")}</p>
        ) : (
          <>
            <p className="text-xs text-muted">{t("rejectedLead")}</p>
            <ul className="divide-y divide-divider">
              {rejected.map((r) => (
                <li key={r.id} className="py-1.5 text-xs">
                  <span className="block truncate">
                    {r.fromAddress || t("unknownSender")}
                    {r.subject && <span className="text-muted"> - {r.subject}</span>}
                  </span>
                  <span className="text-muted">
                    {r.reason ? t(`reason.${r.reason}`) : ""} - {dateTime(r.receivedAt)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Card>
  );
}

/** The file's type, as its extension is commonly written: PDF, JPG. */
function fileType(d: InboxDocument): string {
  const known: Record<string, string> = {
    "application/pdf": "PDF",
    "image/jpeg": "JPG",
    "image/png": "PNG",
    "image/webp": "WEBP",
    "image/heic": "HEIC",
    "image/heif": "HEIF",
  };
  return known[d.mimeType] ?? d.filename.split(".").pop()?.toUpperCase() ?? "-";
}

/** Who sent it: the forwarder of the mail, or whoever uploaded it. */
const senderOf = (d: InboxDocument) => d.fromName ?? d.fromAddress;

/**
 * Every document with no invoice yet, oldest first, as a list: what it is called, who sent it, when it came and what
 * kind of file it is. A click opens it in the panel, where the invoice is made from it.
 */
function DocumentTable({
  documents,
  selectedId,
  onSelect,
  action,
}: {
  documents: InboxDocument[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  action?: React.ReactNode;
}) {
  const t = useTranslations("invoices.inkorg");
  const { dateTime } = useFormat();
  const controls = useTableControls({ sortKey: "received", sortDir: "asc" });
  const columns: Column<InboxDocument>[] = [
    {
      key: "document",
      header: t("col.document"),
      mobile: "title",
      value: (d) => d.filename,
      sortable: true,
      searchable: true,
      cell: (d) => (
        <>
          <span className="font-medium">{d.filename}</span>
          {d.returned && (
            <span className="block text-xs whitespace-normal text-muted">
              {d.returned.from
                ? t("returned", { unit: d.returned.from, reason: d.returned.reason })
                : t("returnedNoUnit", { reason: d.returned.reason })}
            </span>
          )}
        </>
      ),
    },
    {
      key: "from",
      header: t("col.from"),
      mobile: "meta",
      value: (d) => senderOf(d) ?? "",
      sortable: true,
      searchable: true,
      cell: (d) => (
        <span className="whitespace-nowrap">
          {senderOf(d) ?? <span className="text-muted">{t("uploadedByUnknown")}</span>}
        </span>
      ),
    },
    {
      key: "received",
      header: t("col.received"),
      mobile: "meta",
      value: (d) => d.receivedAt,
      sortable: true,
      cell: (d) => <span className="whitespace-nowrap tabular-nums">{dateTime(d.receivedAt)}</span>,
    },
    {
      key: "type",
      header: t("col.type"),
      mobile: "trailing",
      value: (d) => fileType(d),
      sortable: true,
      cell: (d) => <span className="text-muted">{fileType(d)}</span>,
    },
  ];
  return (
    <Card>
      <ClientDataTable
        columns={columns}
        rows={documents}
        controls={controls}
        rowKey={(d) => d.id}
        // A real link for the keyboard and a new tab, kept from navigating: a click opens the panel beside the list.
        rowHref={(d) => `/inbox?document=${d.id}`}
        rowScroll={false}
        onRowClick={(d, e) => {
          e.preventDefault();
          onSelect(d.id);
        }}
        rowClassName={(d) =>
          d.id === selectedId
            ? "bg-accent-soft shadow-[inset_2px_0_0_var(--color-accent)] hover:bg-accent-soft"
            : undefined
        }
        action={action}
        searchPlaceholder={t("searchPlaceholder")}
        empty={documents.length === 0 ? t("emptyTitle") : t("noMatch")}
      />
    </Card>
  );
}
