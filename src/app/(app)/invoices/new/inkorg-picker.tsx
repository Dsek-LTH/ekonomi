"use client";

// Choosing a document from the Inkorg in the document panel of a new levfaktura, laid out as Fortnox's "Välj bild": one
// at a time, with the whole list behind the button that names it, and Koppla under it. The panel's own viewer draws it
// between the two. The documents linked already are the panel's own to arrange (Arrange in receipt-panel.tsx).
import { useTranslations } from "next-intl";
import { ReceiptPanelFooter, ReceiptPanelHeader } from "@/components/receipt/receipt-panel";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { IconChevronLeft, IconChevronRight, IconLink, IconX } from "@/components/ui/icons";
import { useFormat } from "@/lib/ui/use-format";
import type { InboxDocument } from "@/lib/data/invoice-inbox";
import { senderOf } from "../../inbox/document-text";

export function InkorgPicker({
  documents,
  shown,
  onShow,
  onLink,
  onClose,
  disabled,
}: {
  /** Those in the Inkorg and not on the invoice yet, oldest first. */
  documents: InboxDocument[];
  /** None when everything in the Inkorg is on the invoice: the panel then takes a file instead. */
  shown: InboxDocument | undefined;
  onShow: (id: string) => void;
  onLink: (id: string) => void;
  /** Back from choosing to the invoice's own documents. Left out while it has none. */
  onClose?: () => void;
  disabled: boolean;
}) {
  const t = useTranslations("invoices.new");
  const tInkorg = useTranslations("invoices.inkorg");
  const { date } = useFormat();

  const at = shown ? documents.indexOf(shown) : -1;
  const before = documents[at - 1];
  const after = documents[at + 1];

  return (
    <>
      <ReceiptPanelHeader>
        <div className="flex h-12 items-center gap-2 bg-surface px-3">
          {shown ? (
            <>
              <Combobox
                pill
                className="flex-1"
                options={documents.map((d) => ({
                  value: d.id,
                  short: d.filename,
                  label: [d.filename, senderOf(d), date(d.receivedAt)].filter(Boolean).join(" - "),
                }))}
                value={shown.id}
                onChange={onShow}
                searchPlaceholder={tInkorg("searchPlaceholder")}
                aria-label={t("pickDocument")}
              />
              <span className="shrink-0 text-xs tabular-nums text-muted">
                {t("position", { n: at + 1, total: documents.length })}
              </span>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="secondary"
                  iconOnly={t("previous")}
                  disabled={!before}
                  onClick={() => before && onShow(before.id)}
                >
                  <IconChevronLeft className="size-4" />
                </Button>
                <Button
                  variant="secondary"
                  iconOnly={t("next")}
                  disabled={!after}
                  onClick={() => after && onShow(after.id)}
                >
                  <IconChevronRight className="size-4" />
                </Button>
              </div>
            </>
          ) : (
            <p className="min-w-0 flex-1 truncate pl-1 text-sm font-medium">{t("inboxEmpty")}</p>
          )}
          {onClose && (
            <Button variant="secondary" iconOnly={t("closeInbox")} onClick={onClose}>
              <IconX className="size-4" />
            </Button>
          )}
        </div>
      </ReceiptPanelHeader>
      {shown && (
        <ReceiptPanelFooter>
          <div className="flex items-center gap-3 px-4 py-3">
            {/* Who sent it and when, which the document itself does not say. */}
            <p className="min-w-0 flex-1 truncate text-xs text-muted">
              {senderOf(shown) ?? tInkorg("uploadedByUnknown")} - {date(shown.receivedAt)}
            </p>
            <Button disabled={disabled} onClick={() => onLink(shown.id)}>
              <IconLink className="size-4" />
              {t("link")}
            </Button>
          </div>
        </ReceiptPanelFooter>
      )}
    </>
  );
}
