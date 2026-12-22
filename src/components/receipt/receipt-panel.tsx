"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { ReceiptViewer, type ViewerDocument } from "@/components/receipt/receipt-viewer";
import { DocumentStrip } from "@/components/receipt/document-strip";
import { NO_PANEL, arrivalAction, type PanelState } from "@/lib/ui/receipt-arrival";
import { Button, PlainButton } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { MenuItem } from "@/components/ui/menu";
import { ViewerBar, type ViewerTool } from "@/components/receipt/viewer-bar";
import { FLOAT } from "@/components/receipt/viewer-parts";
import {
  IconChevronRight,
  IconPlus,
  IconReceipt,
  IconTrash,
  IconUpload,
  IconX,
} from "@/components/ui/icons";
import { cn } from "@/lib/ui/utils";
import { usePhone } from "@/lib/ui/media";
import {
  RECEIPT_COLLAPSED_COOKIE,
  RECEIPT_MAX_FRACTION,
  RECEIPT_MIN_WIDTH,
  RECEIPT_WIDTH_COOKIE,
  RECEIPT_WIDE_WIDTH_COOKIE,
} from "@/lib/ui/receipt-panel-cookies";

const RECEIPT_FOLD_MS = 320;

const MIN_WIDTH = RECEIPT_MIN_WIDTH;
const MAX_FRACTION = RECEIPT_MAX_FRACTION;

/** The panel's width for CSS: a share of the frame it lies in, never under MIN_WIDTH. */
const widthCss = (share: number) => `max(${MIN_WIDTH}px, ${(share * 100).toFixed(2)}%)`;

// Floating, as the viewer's own tools (receipt-viewer-impl.tsx), on the same surface.
const FLOATING_BTN = `flex size-9 items-center justify-center rounded-control text-foreground/60 transition-colors hover:bg-hover hover:text-foreground ${FLOAT}`;

export interface UploadCopy {
  lead?: string;
  leadShort?: string;
  fileTypes?: string;
  action?: string;
  addLabel?: string;
  /** While `uploading`: what is happening to the file, for a page that does more than store it. */
  busy?: string;
  busyHint?: string;
}

type Source = {
  docs: ViewerDocument[];
  upload?: {
    onFile: (file: File) => void;
    uploading: boolean;
    copy?: UploadCopy;
    multiple?: boolean;
  };
  empty?: { title: string; description?: string };
  arrange?: Arrange;
  /** The page decides when the panel shows, by which documents it gives it (the Inkorg: the one picked). It opens when
   *  the documents change, and its close button calls this to clear them rather than folding it away, on any screen. */
  onClose?: () => void;
  /** The document is the page's work (the Inkorg): the panel is wider, at a width of its own. */
  wide?: boolean;
  /** Take the shown document away for good (the Inkorg deletes it): a button in the viewer's tools. */
  remove?: { label: string; busy: boolean; run: () => void };
};

export interface Arrange {
  keys: string[];
  onReorder: (keys: string[]) => void;
  onRemove: (key: string) => void;
  disabled?: boolean;
}

type Ctx = {
  source: Source | null;
  setSource: (s: Source | null) => void;
  collapsed: boolean;
  setCollapsed: (next: boolean, persist?: boolean) => void;
  /** A share of the frame, 0 to MAX_FRACTION. */
  width: number;
  setWidth: (w: number) => void;
  /** The same, for a wide source (Source.wide). */
  wideWidth: number;
  setWideWidth: (w: number) => void;
  footerSlot: HTMLElement | null;
  setFooterSlot: (el: HTMLElement | null) => void;
  coverSlot: HTMLElement | null;
  setCoverSlot: (el: HTMLElement | null) => void;
  /** How many ReceiptPanelCovers are mounted. While any is, the documents are hidden under it. */
  covers: number;
  setCovers: React.Dispatch<React.SetStateAction<number>>;
  /** Bumped to ask the column to open, with its slide-in: the phone's receipt row lives in the page. */
  openRequests: number;
  requestOpen: () => void;
  /** Open the column's file picker, or the panel when it has none drawn (`usePickReceipt`). */
  pick: () => void;
  /** Lent by the column while it takes uploads. */
  lendPicker: (open: (() => void) | null) => void;
};

const PanelCtx = createContext<Ctx | null>(null);

function usePanel(): Ctx {
  const ctx = useContext(PanelCtx);
  if (!ctx) throw new Error("Receipt panel used outside ReceiptPanelProvider");
  return ctx;
}

export function useReceiptTabShowing(): boolean {
  const { source, collapsed } = usePanel();
  return Boolean(source) && collapsed && !isAwaitingUpload(source);
}

/** The page's documents, for showing them outside the panel (the phone's receipt row). Null while it has none. */
export function useReceiptDocuments(): ViewerDocument[] | null {
  return usePanel().source?.docs ?? null;
}

/**
 * Ask for a document from outside the panel ("Saknas: kvitto" in the action bar). Opens the file picker at once when
 * the column has one, which needs the click's own call stack (a browser opens no picker otherwise), else the panel.
 */
export function usePickReceipt(): () => void {
  return usePanel().pick;
}

/** Open the panel the way its own tab does, sliding in. For a control outside it (the phone's receipt row). */
export function useOpenReceiptPanel(): () => void {
  return usePanel().requestOpen;
}

const isAwaitingUpload = (source: Source | null) =>
  Boolean(source && source.docs.length === 0 && source.upload);

const writeCookie = (name: string, value: string) => {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
};

export function ReceiptPanelProvider({
  defaultCollapsed,
  defaultWidth,
  defaultWideWidth,
  children,
}: {
  defaultCollapsed: boolean;
  defaultWidth: number;
  defaultWideWidth: number;
  children: React.ReactNode;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [collapsed, setCollapsedState] = useState(defaultCollapsed);
  const [width, setWidthState] = useState(defaultWidth);
  const [wideWidth, setWideWidth] = useState(defaultWideWidth);
  const [footerSlot, setFooterSlot] = useState<HTMLElement | null>(null);
  const [coverSlot, setCoverSlot] = useState<HTMLElement | null>(null);
  const [covers, setCovers] = useState(0);
  const [openRequests, setOpenRequests] = useState(0);
  const requestOpen = useCallback(() => setOpenRequests((n) => n + 1), []);
  const pickerRef = useRef<(() => void) | null>(null);
  const lendPicker = useCallback((open: (() => void) | null) => {
    pickerRef.current = open;
  }, []);
  const pick = useCallback(
    () => (pickerRef.current ? pickerRef.current() : requestOpen()),
    [requestOpen],
  );

  const setCollapsed = useCallback((next: boolean, persist = true) => {
    setCollapsedState(next);
    if (persist) writeCookie(RECEIPT_COLLAPSED_COOKIE, next ? "1" : "0");
  }, []);

  const setWidth = useCallback((w: number) => setWidthState(w), []);

  const value = useMemo(
    () => ({
      source,
      setSource,
      collapsed,
      setCollapsed,
      width,
      setWidth,
      wideWidth,
      setWideWidth,
      footerSlot,
      setFooterSlot,
      coverSlot,
      setCoverSlot,
      covers,
      setCovers,
      openRequests,
      requestOpen,
      pick,
      lendPicker,
    }),
    [
      source,
      collapsed,
      setCollapsed,
      width,
      setWidth,
      wideWidth,
      footerSlot,
      coverSlot,
      covers,
      openRequests,
      requestOpen,
      pick,
      lendPicker,
    ],
  );

  return <PanelCtx.Provider value={value}>{children}</PanelCtx.Provider>;
}

export function ReceiptPanelSource({
  documents,
  receiptId = null,
  documentUrl,
  previewUrl,
  mimeType,
  filename,
  onFile,
  uploading = false,
  multiple = false,
  uploadCopy,
  emptyTitle,
  emptyDescription,
  arrange,
  onClose,
  wide = false,
  remove,
}: {
  documents?: ViewerDocument[];
  receiptId?: string | null;
  documentUrl?: string | null;
  previewUrl?: string | null;
  mimeType?: string;
  filename?: string;
  onFile?: (file: File) => void;
  uploading?: boolean;
  multiple?: boolean;
  uploadCopy?: UploadCopy;
  emptyTitle?: string;
  emptyDescription?: string;
  arrange?: Arrange;
  /** See Source.onClose. */
  onClose?: () => void;
  /** See Source.wide. */
  wide?: boolean;
  /** See Source.remove. */
  remove?: { label: string; busy?: boolean; run: () => void };
}) {
  const { setSource } = usePanel();

  const removeRef = useRef(remove);
  useEffect(() => {
    removeRef.current = remove;
  });
  const removeLabel = remove?.label ?? null;
  const removeBusy = Boolean(remove?.busy);
  const stableRemove = useMemo(
    () =>
      removeLabel === null
        ? undefined
        : { label: removeLabel, busy: removeBusy, run: () => removeRef.current?.run() },
    [removeLabel, removeBusy],
  );

  const arrangeRef = useRef(arrange);
  useEffect(() => {
    arrangeRef.current = arrange;
  });
  const arrangeKey = arrange ? JSON.stringify([arrange.keys, Boolean(arrange.disabled)]) : "";
  const stableArrange = useMemo<Arrange | undefined>(() => {
    if (!arrangeKey) return undefined;
    const [keys, disabled] = JSON.parse(arrangeKey) as [string[], boolean];
    return {
      keys,
      disabled,
      onReorder: (next) => arrangeRef.current?.onReorder(next),
      onRemove: (key) => arrangeRef.current?.onRemove(key),
    };
  }, [arrangeKey]);

  const handler = useRef(onFile);
  useEffect(() => {
    handler.current = onFile;
  });
  const accepts = Boolean(onFile);
  const stableOnFile = useCallback((file: File) => handler.current?.(file), []);

  const closer = useRef(onClose);
  useEffect(() => {
    closer.current = onClose;
  });
  const closable = Boolean(onClose);
  const stableOnClose = useCallback(() => closer.current?.(), []);

  const copyKey = JSON.stringify(uploadCopy ?? null);
  const copyRef = useRef(uploadCopy);
  useEffect(() => {
    copyRef.current = uploadCopy;
  });

  const shorthand = previewUrl ?? documentUrl ?? (receiptId ? `/api/receipts/${receiptId}` : null);
  const docs: ViewerDocument[] =
    documents ??
    (shorthand ? [{ src: shorthand, mimeType: mimeType ?? "application/pdf", filename }] : []);

  const docsKey = JSON.stringify(docs);
  const docsRef = useRef(docs);
  useEffect(() => {
    docsRef.current = docs;
  });

  useEffect(() => {
    if (docsRef.current.length === 0 && !accepts && !emptyTitle) {
      setSource(null);
      return;
    }
    setSource({
      docs: docsRef.current,
      upload: accepts
        ? { onFile: stableOnFile, uploading, copy: copyRef.current, multiple }
        : undefined,
      empty: emptyTitle ? { title: emptyTitle, description: emptyDescription } : undefined,
      arrange: stableArrange,
      onClose: closable ? stableOnClose : undefined,
      wide,
      remove: stableRemove,
    });
    return () => setSource(null);
  }, [
    docsKey,
    copyKey,
    accepts,
    uploading,
    multiple,
    stableOnFile,
    emptyTitle,
    emptyDescription,
    stableArrange,
    closable,
    stableOnClose,
    wide,
    stableRemove,
    setSource,
  ]);

  return null;
}

export function ReceiptPanelFooter({ children }: { children: React.ReactNode }) {
  const { footerSlot } = usePanel();
  return footerSlot ? createPortal(children, footerSlot) : null;
}

/**
 * Something to read in the panel in place of the documents, such as the mail they came in. The documents stay
 * mounted underneath, so going back to them keeps their page and zoom. The footer stays.
 */
export function ReceiptPanelCover({ children }: { children: React.ReactNode }) {
  const { coverSlot, setCovers } = usePanel();
  useEffect(() => {
    setCovers((n) => n + 1);
    return () => setCovers((n) => n - 1);
  }, [setCovers]);
  return coverSlot ? createPortal(children, coverSlot) : null;
}

export function ReceiptPanelColumn() {
  const {
    source: liveSource,
    collapsed,
    setCollapsed,
    width: narrowWidth,
    setWidth: setNarrowWidth,
    wideWidth,
    setWideWidth,
    setFooterSlot,
    setCoverSlot,
    covers,
    openRequests,
    requestOpen,
    lendPicker,
  } = usePanel();
  const covered = covers > 0;
  const t = useTranslations("receipt");
  // A page that closes the panel itself (Source.onClose) takes its source away at once. The last one is held here
  // while the panel slides out, so it leaves as it came and does not vanish.
  const [held, setHeld] = useState(liveSource);
  if (liveSource && liveSource !== held) setHeld(liveSource);
  const source = liveSource ?? held;
  // A wide source (the Inkorg) has a width of its own, dragged and kept apart from every other page's.
  const wide = Boolean(source?.wide);
  const width = wide ? wideWidth : narrowWidth;
  const setWidth = wide ? setWideWidth : setNarrowWidth;
  const widthCookie = wide ? RECEIPT_WIDE_WIDTH_COOKIE : RECEIPT_WIDTH_COOKIE;
  const widthRef = useRef(width);
  useEffect(() => {
    widthRef.current = width;
  }, [width]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [over, setOver] = useState(false);
  const dragDepth = useRef(0);
  const [currentDoc, setCurrentDoc] = useState(0);
  const [jumpTo, setJumpTo] = useState<{ index: number; seq: number } | null>(null);

  const [leaving, setLeaving] = useState(false);
  const [entering, setEntering] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const narrow = usePhone();
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null);
  const awaitingUpload = isAwaitingUpload(source);
  // On a phone a page with onClose decides: open while it gives documents, closed otherwise (no dropzone).
  const owned = narrow && Boolean(source?.onClose);
  const open = !liveSource
    ? false
    : owned
      ? Boolean(source && source.docs.length > 0)
      : !collapsed || (awaitingUpload && !narrow);

  const was = useRef<PanelState>(NO_PANEL);
  useEffect(() => {
    const now: PanelState = {
      source: Boolean(source),
      receipt: Boolean(source && source.docs.length > 0),
      awaiting: awaitingUpload,
      docs: source?.docs.map((d) => d.src).join("|") ?? "",
    };
    const phone = window.matchMedia("(max-width: 767px)").matches;
    const before = was.current;
    was.current = now;
    // The page owns open and closed on a phone (Source.onClose): no rule of the panel's own applies.
    if (phone && source?.onClose) return;
    // Decided in the one place that sees the documents change, so no other rule runs after it (lib/ui/receipt-arrival).
    const action = arrivalAction(before, now, { phone, openOnChange: Boolean(source?.onClose) });
    if (action === "open") requestOpen();
    else if (action === "fold") setCollapsed(true, false);
    else if (action === "unfold") setCollapsed(false, false);
  }, [source, awaitingUpload, setCollapsed, requestOpen]);

  // A request to open (the phone's receipt row, or the arrival rule for a page that asked) slides it in. In an effect,
  // not during render: opening sets the provider's state, which no component may do while another renders.
  const seenRequests = useRef(openRequests);
  useEffect(() => {
    if (seenRequests.current === openRequests) return;
    seenRequests.current = openRequests;
    setLeaving(false);
    // Folded: slide in. Already open (another document picked in the Inkorg) there is nothing to slide, but a slide
    // already under way is left to run. Picking the first document both starts one (the layout effect below) and
    // asks to open, and turning it off here stopped it whenever this landed before the start had been painted.
    setEntering((sliding) => sliding || collapsed);
    setCollapsed(false);
  }, [openRequests, collapsed, setCollapsed]);

  // Lent to the provider while this page takes uploads (`usePickReceipt`). The input is only drawn while the column is,
  // so without it the panel is opened instead, where the reader picks the file.
  const takesUploads = Boolean(source?.upload);
  useEffect(() => {
    if (!takesUploads) return;
    lendPicker(() => (fileInput.current ? fileInput.current.click() : requestOpen()));
    return () => lendPicker(null);
  }, [takesUploads, lendPicker, requestOpen]);

  // Opened by the page on a phone (Source.onClose): slide in, as the panel's own opening does. A layout effect, so the
  // starting position is set before the browser paints the panel at its end.
  // The same on a wide screen for a page that opens and closes it itself (the Inkorg, as a document is picked and put
  // away). Gone, it slides out with the source held above, which is then let go.
  const closable = Boolean(source?.onClose);
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const before = wasOpen.current;
    wasOpen.current = open;
    if ((owned || closable) && open && !before) {
      timers.current.forEach(clearTimeout);
      setLeaving(false);
      setEntering(true);
    }
    if (!liveSource && held) {
      // Only a page that closes it slides it out. Leaving any other page, it goes with the page.
      if (!before || !closable) {
        setHeld(null);
        return;
      }
      setEntering(false);
      setLeaving(true);
      timers.current.push(
        window.setTimeout(() => {
          setLeaving(false);
          setHeld(null);
        }, RECEIPT_FOLD_MS),
      );
    }
  }, [owned, closable, open, liveSource, held]);

  // Two frames, not one: a single rAF can still be coalesced into the commit that
  // mounted the panel, and a browser that has never painted the starting value has
  // nothing to transition from, which is the bug this whole dance is about.
  useEffect(() => {
    if (!entering) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setEntering(false));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [entering]);

  useEffect(() => {
    if (!open || !source) return;
    const mobile = window.matchMedia("(max-width: 767px)");
    if (!mobile.matches) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open, source]);

  const panelRef = useRef<HTMLElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  const tabRef = useRef<HTMLButtonElement>(null);
  const handBackFocus = useRef(false);

  useLayoutEffect(() => {
    if (open || !handBackFocus.current) return;
    handBackFocus.current = false;
    tabRef.current?.focus();
  }, [open]);
  const frame = useRef(0);
  const pending = useRef(0);

  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const panel = panelRef.current;
    const frameWidth =
      (panel?.offsetParent as HTMLElement | null)?.clientWidth || window.innerWidth;
    const startWidth = panel?.getBoundingClientRect().width ?? widthRef.current * frameWidth;
    setDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    // Dragged in pixels, kept as a share of the frame.
    const paint = () => {
      frame.current = 0;
      widthRef.current = pending.current;
      panelRef.current?.style.setProperty("--receipt-w", widthCss(pending.current));
      spacerRef.current?.style.setProperty("--receipt-w", widthCss(pending.current));
    };

    const onMove = (ev: PointerEvent) => {
      const max = Math.max(MIN_WIDTH, frameWidth * MAX_FRACTION);
      const px = Math.min(max, Math.max(MIN_WIDTH, startWidth + (startX - ev.clientX)));
      pending.current = Math.min(MAX_FRACTION, px / frameWidth);
      if (!frame.current) frame.current = requestAnimationFrame(paint);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      const final = pending.current;
      widthRef.current = final;
      setWidth(final);
      setDragging(false);
      writeCookie(widthCookie, final.toFixed(3));
    };
    pending.current = widthRef.current;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (!source) return null;

  const upload = source.upload;
  const pick = () => fileInput.current?.click();

  const foldAway = () => {
    // The page's to close: it clears the documents, and the panel goes with them. Folded instead, its tab would only
    // bring back a document the reader has put away.
    if (source.onClose) {
      source.onClose?.();
      return;
    }
    handBackFocus.current = panelRef.current?.contains(document.activeElement) ?? false;
    setEntering(false);
    setLeaving(true);
    setCollapsed(true);
    timers.current.push(window.setTimeout(() => setLeaving(false), RECEIPT_FOLD_MS));
  };

  const unfold = () => {
    setLeaving(false);
    setEntering(true);
    setCollapsed(false);
  };

  const take = (list: FileList | null | undefined) => {
    if (!upload || upload.uploading) return;
    const files = Array.from(list ?? []);
    for (const file of upload.multiple ? files : files.slice(0, 1)) upload.onFile(file);
  };

  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const dropHandlers = upload
    ? {
        onDragEnter: (e: React.DragEvent) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          dragDepth.current += 1;
          setOver(true);
        },
        onDragOver: (e: React.DragEvent) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = upload.uploading ? "none" : "copy";
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!isFileDrag(e)) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setOver(false);
        },
        onDrop: (e: React.DragEvent) => {
          if (!isFileDrag(e)) return;
          e.preventDefault();
          dragDepth.current = 0;
          setOver(false);
          take(e.dataTransfer.files);
        },
      }
    : {};

  const buttons = (
    <>
      {/* From md the panel is put away by the tab on its edge (edgeTab), clear of the document. */}
      {narrow && (
        <PlainButton
          onClick={foldAway}
          title={t("close")}
          aria-label={t("close")}
          aria-expanded
          className={FLOATING_BTN}
        >
          <IconX className="size-4" />
        </PlainButton>
      )}
    </>
  );

  // One way to add a file, and where it is goes by how many there are. With one document the strip of documents
  // is left out, so the document has the panel: adding (and taking it away again, where the page lets it) is in the
  // viewer's tools. With two or more the strip is there, to pick, order and take away, and its last tile adds.
  const arrange = source.arrange;
  const strip = Boolean(arrange) && source.docs.length >= 2;
  const addLabel = upload?.copy?.addLabel ?? t("replace");
  const lone = arrange && source.docs.length === 1 ? arrange : null;
  const removeLabel = t("removeDocumentN", { n: 1 });
  const act = (key: "add" | "remove") => {
    if (key === "add") pick();
    else if (lone) lone.onRemove(lone.keys[0]!);
    else source.remove?.run();
  };
  // The page's own way to take the document away (Source.remove), where arranging does not give one.
  const removal = !lone && source.remove && source.docs.length > 0 ? source.remove : null;
  const hostTools: ViewerTool[] = [
    ...(upload && source.docs.length > 0 && !strip
      ? [
          {
            key: "add",
            label: addLabel,
            icon: upload.uploading ? <Spinner size="sm" /> : <IconPlus className="size-4" />,
            onClick: () => act("add"),
            disabled: upload.uploading,
          },
        ]
      : []),
    ...(lone
      ? [
          {
            key: "remove",
            label: removeLabel,
            icon: <IconTrash className="size-4" />,
            onClick: () => act("remove"),
            disabled: Boolean(lone.disabled) || Boolean(upload?.uploading),
          },
        ]
      : []),
    ...(removal
      ? [
          {
            key: "remove",
            label: removal.label,
            icon: removal.busy ? <Spinner size="sm" /> : <IconTrash className="size-4" />,
            onClick: () => act("remove"),
            disabled: removal.busy,
          },
        ]
      : []),
  ];

  // On a phone a bar of its own over the documents rather than buttons floating on them: close, what is shown, and
  // the viewer's ⋯ (receipt-viewer-impl.tsx, PhoneMenu), which also holds adding a file.
  const first = source.docs[0];
  const barTitle =
    source.docs.length > 1
      ? t("count", { count: source.docs.length })
      : (first?.label ?? first?.filename ?? t("tab"));
  const phoneBar = (
    <div className="relative z-20 flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
      <PlainButton
        onClick={foldAway}
        title={t("close")}
        aria-label={t("close")}
        aria-expanded
        className="flex size-9 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-foreground"
      >
        <IconX className="size-5" />
      </PlainButton>
      <p className="min-w-0 flex-1 truncate text-sm font-semibold">{barTitle}</p>
      {upload?.uploading && <Spinner size="sm" className="shrink-0 text-muted" />}
      <div ref={setBarSlot} className="flex shrink-0 items-center" />
    </div>
  );
  // The same as the tools, as the phone's menu items. Written out rather than mapped from `hostTools`, whose clicks
  // reach the file input.
  const canAdd = Boolean(upload) && source.docs.length > 0 && !strip;
  const barItems =
    canAdd || lone || removal ? (
      <>
        {canAdd && (
          <MenuItem onClick={pick} disabled={upload?.uploading}>
            <IconPlus className="size-4" />
            {addLabel}
          </MenuItem>
        )}
        {lone && (
          <MenuItem
            onClick={() => lone.onRemove(lone.keys[0]!)}
            disabled={Boolean(lone.disabled) || Boolean(upload?.uploading)}
          >
            <IconTrash className="size-4" />
            {removeLabel}
          </MenuItem>
        )}
        {removal && (
          <MenuItem onClick={() => removal.run()} disabled={removal.busy}>
            <IconTrash className="size-4" />
            {removal.label}
          </MenuItem>
        )}
      </>
    ) : undefined;

  const controls = (
    // Absolute, so the panel's own safe-area padding does not move it: it adds the
    // inset itself below md, where the panel covers the screen.
    <div className="absolute left-2 top-[calc(env(safe-area-inset-top)+0.5rem)] z-20 flex items-center gap-1.5 md:top-2">
      {buttons}
    </div>
  );

  const body =
    source.docs.length > 0 ? (
      arrange && strip ? (
        <>
          <ReceiptViewer
            documents={source.docs}
            className="min-h-0 flex-1"
            navigation={{ jumpTo, onCurrentChange: setCurrentDoc }}
          />
          <DocumentStrip
            items={source.docs.map((d, i) => ({ ...d, key: arrange.keys[i] ?? d.src }))}
            current={Math.min(currentDoc, source.docs.length - 1)}
            onSelect={(index) => {
              setCurrentDoc(index);
              setJumpTo((j) => ({ index, seq: (j?.seq ?? 0) + 1 }));
            }}
            onReorder={arrange.onReorder}
            onRemove={arrange.onRemove}
            onAdd={upload ? pick : undefined}
            disabled={Boolean(arrange.disabled) || Boolean(upload?.uploading)}
          />
        </>
      ) : (
        <ReceiptViewer documents={source.docs} className="min-h-0 flex-1" />
      )
    ) : !upload ? (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center text-muted">
        <IconReceipt className="size-8" />
        <p className="mt-3 text-sm font-medium text-foreground">{source.empty?.title}</p>
        {source.empty?.description && (
          <p className="mt-1 max-w-[22rem] text-xs">{source.empty.description}</p>
        )}
      </div>
    ) : (
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center transition-colors",
          over && "bg-accent-soft/40",
        )}
      >
        {upload?.uploading ? (
          <div role="status" className="flex flex-col items-center">
            <span className="flex size-12 items-center justify-center rounded-control bg-accent-soft text-accent">
              <Spinner size="lg" />
            </span>
            <p className="mt-4 text-sm font-medium">{upload.copy?.busy ?? t("uploading")}</p>
            <p className="mt-1 text-xs text-muted">{upload.copy?.busyHint ?? t("uploadingHint")}</p>
          </div>
        ) : (
          <>
            <span className="flex size-12 items-center justify-center rounded-control bg-accent-soft text-accent">
              <IconUpload className="size-6" />
            </span>
            <p className="mt-4 hidden text-sm font-medium md:block">
              {upload?.copy?.lead ?? t("dropzone")}
            </p>
            <p className="mt-4 text-sm font-medium md:hidden">
              {upload?.copy?.leadShort ?? t("pickReceiptLead")}
            </p>
            <p className="mt-1 text-xs text-muted">{upload?.copy?.fileTypes ?? t("fileTypes")}</p>
            <Button className="mt-5" onClick={pick}>
              <IconUpload className="size-4" />
              {upload?.copy?.action ?? t("pickReceipt")}
            </Button>
          </>
        )}
      </div>
    );

  const viewer = (
    <ViewerBar.Provider
      value={narrow ? { slot: barSlot, items: barItems } : { slot: null, tools: hostTools }}
    >
      {narrow ? phoneBar : controls}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* Laid out at full size under a cover, never display: none. A viewer with no size refits when it is shown
            again, and the page would visibly snap into place. Invisible, so it is not read or tabbed into. */}
        <div className={cn("flex min-h-0 flex-1 flex-col", covered && "invisible")}>{body}</div>
        {/* Over the documents, below the floating controls (z-20), which sit over its top left. */}
        <div
          ref={setCoverSlot}
          className={
            // pt-12 clears the floating controls; on a phone the bar is above the cover, not over it.
            covered ? "absolute inset-0 z-10 overflow-y-auto bg-background pt-4 md:pt-12" : "hidden"
          }
        />
      </div>
      {over && source.docs.length > 0 && !upload?.uploading && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-background/80 text-center backdrop-blur-sm">
          <span className="flex size-12 items-center justify-center rounded-control bg-accent-soft text-accent">
            <IconUpload className="size-6" />
          </span>
          <p className="mt-4 text-sm font-medium">{upload?.copy?.addLabel ?? t("replace")}</p>
        </div>
      )}
      <div
        ref={setFooterSlot}
        // On a phone a sheet over the foot of the documents (the Inkorg's form): rounded, lifted, its handle its own.
        // From md on the documents' own background with no line above it, as the tools above them are.
        className="relative z-20 shrink-0 bg-background empty:hidden md:bg-surface max-md:-mt-3 max-md:rounded-t-panel max-md:shadow-[0_-8px_24px_-6px_rgb(0_0_0/0.3)]"
      />
      {upload && (
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf"
          multiple={upload.multiple}
          className="hidden"
          onChange={(e) => {
            take(e.target.files);
            e.target.value = "";
          }}
        />
      )}
    </ViewerBar.Provider>
  );

  // One tab on the panel's left edge, outside it over the page, for both ways: it puts the panel away, and it is what
  // the panel leaves on the edge of the screen when it slides out, so the same button brings it back. Nothing swaps
  // in for it, so nothing flashes or lies over another. A page that closes the panel itself (the Inkorg) has nothing
  // to bring back: its tab only closes, and has no name, as what it shows is not a receipt.
  const foldable = !source.onClose;
  const edgeTab = !narrow && !awaitingUpload && (
    <PlainButton
      ref={tabRef}
      onClick={open ? foldAway : unfold}
      title={open ? (foldable ? t("collapse") : t("close")) : t("expand")}
      aria-label={open ? (foldable ? t("collapse") : t("close")) : t("expand")}
      aria-expanded={open}
      className={cn(
        "pointer-events-auto absolute left-0 top-1/2 z-30 flex -translate-x-full -translate-y-1/2 flex-col items-center gap-2 rounded-l-panel px-1.5 py-3 print:hidden",
        // Edged as the panel is (its border-l), on every side but the one it joins the panel by, where it lies over the
        // panel's border so the two are one shape. Its shadow is cut off there too, so none falls on the panel.
        "border border-r-0 border-border bg-background text-foreground transition-colors hover:bg-hover",
        "shadow-[-2px_0_4px_rgb(0_0_0/0.04),-6px_0_20px_rgb(0_0_0/0.08)] [clip-path:inset(-32px_0_-32px_-32px)]",
      )}
    >
      {foldable && (
        <>
          <IconReceipt className="size-4 shrink-0 text-brand" />
          <span className="text-[11px] font-medium leading-none tracking-wide [writing-mode:vertical-rl]">
            {t("tab")}
          </span>
        </>
      )}
      <IconChevronRight
        className={cn(
          "size-4 shrink-0 text-brand transition-transform duration-300",
          !open && "rotate-180",
        )}
      />
    </PlainButton>
  );

  // Closed by its page, it is leaving from the very render the source went: drawn out of that render, it would come
  // back already out of sight and slide nowhere.
  const departing = !liveSource && Boolean(held) && closable;
  const leavingNow = (leaving || departing) && !open;
  // Folded away: the panel stays, out of sight past the edge, with only its tab showing.
  const parked = !open && !leavingNow && Boolean(liveSource) && !narrow && !awaitingUpload;

  return (
    <>
      {(open || leavingNow) && (
        <div
          ref={spacerRef}
          aria-hidden
          style={{ "--receipt-w": widthCss(width) } as React.CSSProperties}
          className={cn(
            "hidden shrink-0 md:block md:max-w-[70vw] print:hidden",
            !dragging && "receipt-spacer",
            entering || leavingNow ? "w-0" : "w-[var(--receipt-w)]",
          )}
        />
      )}
      {(open || leavingNow || parked) && (
        <aside
          ref={panelRef}
          {...dropHandlers}
          style={{ "--receipt-w": widthCss(width) } as React.CSSProperties}
          className={cn(
            "flex flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:pt-0 md:pb-0 print:hidden",
            "receipt-panel fixed inset-y-0 left-0 right-0 z-40",
            (entering || leavingNow) && "receipt-panel-moving",
            "md:absolute md:left-auto md:z-20 md:w-[var(--receipt-w)] md:max-w-[70vw] md:border-l md:border-t md:border-border",
            leavingNow || parked
              ? "pointer-events-none translate-y-full md:translate-x-full md:translate-y-0"
              : entering && "translate-y-full md:translate-x-full md:translate-y-0",
          )}
        >
          <div
            onPointerDown={startDrag}
            role="separator"
            aria-orientation="vertical"
            aria-label={t("resize")}
            className={cn(
              "absolute inset-y-0 left-0 z-30 hidden w-3 cursor-col-resize touch-none transition-colors md:block",
              dragging ? "bg-accent/40" : "hover:bg-accent/30",
            )}
          />
          {edgeTab}
          {/* Out of reach while it leaves or lies folded, all but the tab. Kept while folded, not drawn afresh: the
              documents are where they were when it comes back, with nothing to load. */}
          <div inert={leavingNow || parked} className="contents">
            {viewer}
          </div>
        </aside>
      )}
    </>
  );
}
