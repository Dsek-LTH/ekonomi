"use client";

// Loaded client-only (via the dynamic wrapper in receipt-viewer.tsx) because pdf.js
// touches browser globals such as DOMMatrix at import time and can't be evaluated
// during SSR.
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import {
  TransformWrapper,
  TransformComponent,
  type ReactZoomPanPinchContentRef,
  type ReactZoomPanPinchRef,
} from "react-zoom-pan-pinch";
import { useTranslations } from "next-intl";
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconDots,
  IconDownload,
  IconMinus,
  IconPlus,
} from "@/components/ui/icons";
import { useFocusTrap } from "@/lib/ui/focus-trap";
import { useMediaQuery, usePhone } from "@/lib/ui/media";
import { cn } from "@/lib/ui/utils";
import { PlainButton } from "@/components/ui/button";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { ViewerBar } from "./viewer-bar";
import { PdfStack, type StackControl } from "./pdf-stack";
import {
  Caption,
  LoadFailed,
  Marks,
  PdfLoading,
  RevealContext,
  TEXT_EXCLUDE,
  TEXT_SELECTOR,
  FLOAT,
  layoutFor,
  type SheetPosition,
  type ViewerDocument,
} from "./viewer-parts";

// The worker is resolved through the bundler so it always matches the installed pdfjs-dist.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const RESIZE_SETTLE_MS = 180;

const ZOOM_SETTLE_MS = 300;

/** Mobile Safari refuses a canvas over 16.7M pixels outright, which is the number this has to stay under. */
const MAX_CANVAS_WIDTH = 3200;

const JUMP_MS = 300;

const JUMP_TOP = 52;

/** Until when a scroll that a jump starts is not taken as the reader moving to another document. */
const quietUntil = () => Date.now() + JUMP_MS + 100;

export type { ViewerDocument, ViewerMark } from "./viewer-parts";

export interface ReceiptViewerProps {
  /** Merging lays a photographed receipt onto a white A4 sheet: right for the Fortnox file (lib/server/pdf-merge.ts), wrong for reading. */
  documents: ViewerDocument[];
  className?: string;
  navigation?: {
    jumpTo: { index: number; seq: number } | null;
    onCurrentChange: (i: number) => void;
  };
}

export default function ReceiptViewerImpl({
  documents,
  className,
  navigation,
}: ReceiptViewerProps) {
  const t = useTranslations("receipt");

  const coarse = useMediaQuery("(pointer: coarse)");
  // On a phone the tools are gestures (pinch, double tap) and one ⋯ menu; the documents scroll with no jump bar.
  const phone = usePhone();
  const bar = useContext(ViewerBar);

  const [fullscreen, setFullscreen] = useState(false);

  const anyPdf = documents.some((d) => d.mimeType === "application/pdf");
  // A stack of nothing but PDFs is drawn by pdf.js's own page views (pdf-stack.tsx), sharp at any zoom. Anything with
  // a photo or a page drawn here is laid out below, zoomed as one picture.
  const pdfOnly = documents.every((d) => d.mimeType === "application/pdf" && !d.svg);
  const stack = useRef<StackControl>(null);
  const transform = useRef<ReactZoomPanPinchRef>(null);
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const reportPages = useCallback((src: string, n: number) => {
    setPageCounts((prev) => {
      if (n === 0) {
        if (!(src in prev)) return prev;
        const rest = { ...prev };
        delete rest[src];
        return rest;
      }
      return prev[src] === n ? prev : { ...prev, [src]: n };
    });
  }, []);

  const [turns, setTurns] = useState<Record<string, number>>({});

  const docsKey = documents.map((d) => d.src).join("\u0000");
  const [openedFor, setOpenedFor] = useState(docsKey);
  if (openedFor !== docsKey) {
    setOpenedFor(docsKey);
    setPageCounts({});
    setTurns({});
  }
  const totalPages = documents.reduce((n, d) => n + (pageCounts[d.src] ?? 0), 0);

  const containerRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  // Whether the document runs on past the top or the bottom edge, for the shade there (Edges).
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const measureEdges = useCallback(() => {
    const root = containerRef.current;
    if (!root) return;
    let top = false;
    let bottom = false;
    const sc = root.querySelector<HTMLElement>(".pdf-stack");
    if (sc) {
      top = sc.scrollTop > 1;
      bottom = sc.scrollTop + sc.clientHeight < sc.scrollHeight - 1;
    } else {
      const wrap = root.querySelector<HTMLElement>(".react-transform-wrapper");
      const body = root.querySelector<HTMLElement>(".react-transform-component");
      if (wrap && body) {
        const w = wrap.getBoundingClientRect();
        const b = body.getBoundingClientRect();
        top = b.top < w.top - 1;
        bottom = b.bottom > w.bottom + 1;
      }
    }
    setEdges((e) => (e.top === top && e.bottom === bottom ? e : { top, bottom }));
  }, []);
  const sheetRefs = useRef<(HTMLDivElement | null)[]>([]);
  const reportCurrent = useRef<(i: number) => void>(() => {});
  const registerBar = useCallback((set: ((i: number) => void) | null) => {
    reportCurrent.current = set ?? (() => {});
  }, []);
  const onCurrentChange = navigation?.onCurrentChange;
  useEffect(() => {
    if (onCurrentChange) registerBar(onCurrentChange);
  }, [onCurrentChange, registerBar]);
  const jumpQuiet = useRef(0);
  const rotateHold = useRef(false);
  const release = () => {
    rotateHold.current = false;
  };
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const zoomSettle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const settledZoom = useRef(1);
  useEffect(() => () => clearTimeout(zoomSettle.current), []);
  const hovered = useRef(false);

  const [dragging, setDragging] = useState(false);
  const startDrag = (e: React.PointerEvent) => {
    release();
    if (e.pointerType === "touch") return;
    if (e.target instanceof Element && e.target.closest(`${TEXT_SELECTOR}, button`)) return;
    setDragging(true);
  };
  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(false);
    // On the window, and for `pointercancel` as well: a drag that ends off the panel,
    // or that the browser takes over, must not leave a closed hand over a receipt
    // nobody is holding.
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, [dragging]);

  const cursor = dragging ? "cursor-grabbing" : "cursor-grab";

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener("wheel", release, { capture: true, passive: true });
    return () => el.removeEventListener("wheel", release, { capture: true });
  }, [fullscreen]);

  // Settled width, not live width: a PDF page is re-rasterised at every value this
  // takes, so dragging the panel's edge, or resizing the window, meant a full pdf.js
  // render per frame, and the drag crawled.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let measured = false;
    const ro = new ResizeObserver(() => {
      if (!measured) {
        measured = true;
        setWidth(el.clientWidth);
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => setWidth(el.clientWidth), RESIZE_SETTLE_MS);
    });
    ro.observe(el);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, [fullscreen]);

  const [, setStackHeight] = useState(0);
  useEffect(() => {
    const el = stackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStackHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullscreen, docsKey]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root || documents.length < 2) return;
    const visible = new Map<number, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.sheet);
          visible.set(i, e.isIntersecting ? e.intersectionRect.height : 0);
        }
        if (Date.now() < jumpQuiet.current || rotateHold.current) return;
        let best = -1;
        let most = 0;
        for (const [i, h] of visible) {
          if (h > most) {
            most = h;
            best = i;
          }
        }
        if (best >= 0) {
          reportCurrent.current(best);
        }
      },
      { root, threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    );
    for (const el of sheetRefs.current.slice(0, documents.length)) if (el) io.observe(el);
    return () => io.disconnect();
  }, [docsKey, fullscreen, documents.length]);

  const jump = (ctl: ReactZoomPanPinchContentRef, i: number) => {
    const sheet = sheetRefs.current[i];
    const { wrapperComponent: wrapper, contentComponent: content, state } = ctl.instance;
    if (!sheet || !wrapper || !content) return;
    const offset =
      sheet.getBoundingClientRect().top - wrapper.getBoundingClientRect().top - JUMP_TOP;
    const lowest = Math.min(0, wrapper.clientHeight - content.offsetHeight * state.scale);
    const y = Math.min(0, Math.max(lowest, state.positionY - offset));
    jumpQuiet.current = quietUntil();
    rotateHold.current = false;
    reportCurrent.current(i);
    ctl.setTransform(state.positionX, y, state.scale, JUMP_MS, "easeOut");
  };

  /**
   * Bring `el` into sight if it is not: panned so it sits in the middle, up and down, and across too when zoomed in
   * (when the page fits the width there is nothing to the side). Left alone when it is in sight already.
   */
  const reveal = (ctl: ReactZoomPanPinchContentRef, el: Element) => {
    const { wrapperComponent: wrapper, contentComponent: content, state } = ctl.instance;
    if (!wrapper || !content) return;
    const box = el.getBoundingClientRect();
    const view = wrapper.getBoundingClientRect();
    // Clear of the toolbar over the top of the page.
    const top = view.top + JUMP_TOP;
    const inSight =
      box.top >= top &&
      box.bottom <= view.bottom &&
      box.left >= view.left &&
      box.right <= view.right;
    if (inSight) return;
    const dy = box.top + box.height / 2 - (top + view.bottom) / 2;
    const lowest = Math.min(0, wrapper.clientHeight - content.offsetHeight * state.scale);
    const y = Math.min(0, Math.max(lowest, state.positionY - dy));
    let x = state.positionX;
    if (zoom > 1) {
      const dx = box.left + box.width / 2 - (view.left + view.right) / 2;
      const leftmost = Math.min(0, wrapper.clientWidth - content.offsetWidth * state.scale);
      x = Math.min(0, Math.max(leftmost, state.positionX - dx));
    }
    jumpQuiet.current = quietUntil();
    ctl.setTransform(x, y, state.scale, JUMP_MS, "easeOut");
  };

  const docName = (d: ViewerDocument, i: number) =>
    d.label ?? d.filename ?? t("documentN", { n: i + 1 });

  // Both take the document they are about: with several, their buttons are on each document's own caption, so which
  // one they act on is never a guess (it used to be whichever was most in view).
  const rotate = (d: ViewerDocument) => {
    rotateHold.current = true;
    setTurns((prev) => ({ ...prev, [d.src]: ((prev[d.src] ?? 0) + 90) % 360 }));
  };

  /**
   * The document as its file. A link with `download`, which the browser honours for our own URLs and for a file still
   * waiting in the browser (a blob), whatever the route's `inline` says. The file's own name where it has one.
   */
  const download = (d: ViewerDocument) => {
    // An empty href would download this page itself.
    if (!d.src) return;
    const a = document.createElement("a");
    a.href = d.src;
    a.download = d.filename ?? "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  useFocusTrap(fullscreen, containerRef);

  // Sizes change without a scroll: the window, a zoom that resizes the pages, a page that loads in late.
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const ro = new ResizeObserver(() => measureEdges());
    ro.observe(root);
    const held =
      root.querySelector(".pdf-stack > *") ?? root.querySelector(".react-transform-component");
    if (held) ro.observe(held);
    const frame = requestAnimationFrame(measureEdges);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [measureEdges, fullscreen, pdfOnly, documents, zoom, totalPages]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFullscreen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "f" && e.key !== "F") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.isContentEditable) return;
      if (el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return;
      if (!fullscreen && !hovered.current) return;
      e.preventDefault();
      setFullscreen((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  useEffect(() => {
    if (!fullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [fullscreen]);

  const { inset, pageWidth: pdfWidth } = layoutFor(width, phone);

  const pixelRatio = useMemo(() => {
    if (!anyPdf || !pdfWidth) return undefined;
    const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    const base = coarse ? Math.min(dpr, 2) : Math.max(2, dpr);
    const share = Math.max(base, MAX_CANVAS_WIDTH / pdfWidth / Math.sqrt(Math.max(1, totalPages)));
    return Math.max(1, Math.min(base * zoom, share));
  }, [anyPdf, pdfWidth, zoom, totalPages, coarse]);

  if (documents.length === 0) return null;

  // Room above and below the stack, for the captions and the jump bar.
  const stackPad =
    documents.length > 1
      ? phone
        ? bar?.slot
          ? "pb-4 pt-2"
          : "pb-4 pt-10"
        : "pb-14 pt-10"
      : undefined;
  const positionOf = (d: ViewerDocument, i: number): SheetPosition | undefined =>
    documents.length > 1 ? { index: i, total: documents.length, name: docName(d, i) } : undefined;
  const actionsOf = (d: ViewerDocument, i: number) =>
    phone ? undefined : (
      <DocumentActions
        name={docName(d, i)}
        onRotate={() => rotate(d)}
        onDownload={() => download(d)}
        compact
      />
    );

  // What the tools do, to whichever stack is shown.
  const tools: Tools = {
    zoomIn: () => (pdfOnly ? stack.current?.zoomIn() : transform.current?.zoomIn()),
    zoomOut: () => (pdfOnly ? stack.current?.zoomOut() : transform.current?.zoomOut()),
    reset: () => (pdfOnly ? stack.current?.reset() : transform.current?.resetTransform()),
    jump: (i) => {
      if (!pdfOnly) {
        if (transform.current) jump(transform.current, i);
        return;
      }
      rotateHold.current = false;
      reportCurrent.current(i);
      stack.current?.jump(i);
    },
  };

  // The tools in a bar of their own above the documents, never over them: zoom and turn, then what the file is for
  // (download, and what the host adds: add a file, take it away), going full screen at the far end. The words beside
  // the icons only where the bar has room for them. As tall as the page's tabs beside it (section-nav.tsx, h-11). On the
  // documents' own background with no line under it: one surface with the viewer, not a bar laid on it.
  const lone = documents.length === 1 ? documents[0]! : null;
  const toolbar = phone ? null : (
    <div
      role="toolbar"
      aria-label={t("tools")}
      className="@container relative z-10 flex h-11 shrink-0 items-center gap-0.5 bg-surface px-1.5"
    >
      {lone && (
        <BarBtn label={t("rotateDoc", { name: docName(lone, 0) })} onClick={() => rotate(lone)}>
          <RotateIcon />
        </BarBtn>
      )}
      <BarBtn label={t("zoomIn")} onClick={() => tools.zoomIn()}>
        <IconPlus className="size-4" />
      </BarBtn>
      <BarBtn label={t("zoomOut")} onClick={() => tools.zoomOut()}>
        <IconMinus className="size-4" />
      </BarBtn>
      <BarBtn label={t("reset")} onClick={() => tools.reset()}>
        <ResetIcon />
      </BarBtn>
      {/* A lone document has no caption to carry its download, and nothing else it could be about. */}
      {lone && (
        <>
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          <BarBtn
            label={t("downloadDoc", { name: docName(lone, 0) })}
            text={t("download")}
            onClick={() => download(lone)}
          >
            <IconDownload className="size-4" />
          </BarBtn>
        </>
      )}
      {bar?.tools?.map((tool) => (
        <BarBtn
          key={tool.key}
          label={tool.label}
          text={tool.label}
          onClick={tool.onClick}
          disabled={tool.disabled}
        >
          {tool.icon}
        </BarBtn>
      ))}
      <span className="flex-1" />
      <BarBtn
        label={fullscreen ? t("exitFullscreen") : t("fullscreen")}
        title={fullscreen ? t("exitFullscreenKey") : t("fullscreenKey")}
        onClick={() => setFullscreen((v) => !v)}
      >
        {fullscreen ? <CloseIcon /> : <ExpandIcon />}
      </BarBtn>
    </div>
  );

  // The phone's menu and the jump bar, the same over either stack.
  const chrome = (
    <>
      {phone ? (
        <PhoneMenu
          bar={bar}
          documents={documents}
          docName={docName}
          zoomed={zoom !== 1}
          onRotate={rotate}
          onDownload={download}
          onReset={() => tools.reset()}
        />
      ) : null}

      {navigation && <JumpOnRequest request={navigation.jumpTo} onJump={(i) => tools.jump(i)} />}
      {documents.length > 1 && !navigation && !phone && (
        <JumpBar
          items={documents.map((d, i) => ({ key: d.src, name: docName(d, i) }))}
          onJump={(i) => tools.jump(i)}
          register={registerBar}
        />
      )}
    </>
  );

  const content = pdfOnly ? (
    <>
      {chrome}
      <RevealContext.Provider value={(el) => stack.current?.reveal(el)}>
        <PdfStack
          documents={documents}
          phone={phone}
          coarse={coarse}
          turns={turns}
          ctlRef={stack}
          stackClassName={stackPad}
          position={positionOf}
          actions={actionsOf}
          sheetRef={(i, el) => {
            sheetRefs.current[i] = el;
          }}
          onZoom={setZoom}
          onPages={reportPages}
          jumpQuiet={jumpQuiet}
        />
      </RevealContext.Provider>
    </>
  ) : (
    <TransformWrapper
      ref={transform}
      minScale={0.5}
      maxScale={10}
      // Up and down only while the page fits the width: there is nothing to the side to pan to. Zoomed in, the page is
      // wider than the panel and both ways open up.
      // "button": a caption's own buttons are pressed, not grabbed.
      panning={{ excluded: [TEXT_EXCLUDE, "button"], lockAxisX: zoom <= 1 }}
      // A double tap on a phone goes in and back out, as a photo does; a double click keeps zooming in.
      doubleClick={{ mode: coarse ? "toggle" : "zoomIn", excluded: [TEXT_EXCLUDE, "button"] }}
      wheel={{ step: 0.005, wheelDisabled: true }}
      trackPadPanning={{ disabled: false, lockAxisX: zoom <= 1 }}
      // Pan on the compositor (translate3d). The library defaults to 2D because 3D blurs SVG on Safari.
      customTransform={(x, y, scale) => `translate3d(${x}px, ${y}px, 0) scale(${scale})`}
      // Settled before it reaches state: re-rasterising an A4 page every frame costs too much.
      onTransform={(_ref, state) => {
        measureEdges();
        const scale = state.scale;
        // Back at the scale we last rendered: any pending settle is aimed at the wrong number.
        if (scale === settledZoom.current) {
          clearTimeout(zoomSettle.current);
          return;
        }
        clearTimeout(zoomSettle.current);
        zoomSettle.current = setTimeout(() => {
          settledZoom.current = scale;
          setZoom(scale);
        }, ZOOM_SETTLE_MS);
      }}
    >
      {(ctl) => (
        <>
          {chrome}

          <RevealContext.Provider value={(el) => reveal(ctl, el)}>
            <TransformComponent
              wrapperStyle={{ width: "100%", height: "100%" }}
              contentStyle={{
                width: "100%",
                minHeight: "100%",
                alignItems: "center",
                justifyContent: "center",
                padding: "0.5rem",
                willChange: "transform",
              }}
            >
              <div
                ref={stackRef}
                className={cn("flex w-full flex-col items-center gap-10", stackPad)}
                style={inset > 24 ? { paddingInline: (inset - 24) / 2 } : undefined}
              >
                {documents.map((d, i) => (
                  <div
                    key={d.src}
                    ref={(el) => {
                      sheetRefs.current[i] = el;
                    }}
                    data-sheet={i}
                    className="w-full"
                  >
                    <DocumentSheet
                      doc={d}
                      position={positionOf(d, i)}
                      actions={actionsOf(d, i)}
                      width={pdfWidth}
                      pixelRatio={pixelRatio}
                      turn={turns[d.src] ?? 0}
                      selectable={!coarse}
                      onPages={reportPages}
                    />
                  </div>
                ))}
              </div>
            </TransformComponent>
          </RevealContext.Provider>
        </>
      )}
    </TransformWrapper>
  );

  if (fullscreen) {
    return createPortal(
      <div className="fixed inset-0 z-100 flex flex-col bg-black/90">
        {toolbar}
        <div
          ref={containerRef}
          onPointerDown={startDrag}
          onScrollCapture={measureEdges}
          className={cn(
            "relative min-h-0 flex-1 overflow-hidden",
            !pdfOnly && "touch-none",
            cursor,
          )}
        >
          {content}
          <Edges top={edges.top} bottom={edges.bottom} />
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <div className={cn("flex flex-col", className)}>
      {toolbar}
      <div
        ref={containerRef}
        onPointerEnter={() => (hovered.current = true)}
        onPointerLeave={() => (hovered.current = false)}
        onPointerDown={startDrag}
        onScrollCapture={measureEdges}
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden bg-surface",
          !pdfOnly && "touch-none",
          cursor,
        )}
      >
        {content}
        <Edges top={edges.top} bottom={edges.bottom} />
      </div>
    </div>
  );
}

/** A soft shade along the top and the bottom of the frame while the document runs on under the bar there, as a list
 *  scrolled under a sticky head shows. Over the document, never taking a click. */
function Edges({ top, bottom }: { top: boolean; bottom: boolean }) {
  const shade =
    "pointer-events-none absolute inset-x-0 z-20 h-4 from-black/12 to-transparent transition-opacity duration-200 ease-[var(--ease-out-quint)] dark:from-black/45";
  return (
    <>
      <span
        aria-hidden
        className={cn(shade, "top-0 bg-linear-to-b", top ? "opacity-100" : "opacity-0")}
      />
      <span
        aria-hidden
        className={cn(shade, "bottom-0 bg-linear-to-t", bottom ? "opacity-100" : "opacity-0")}
      />
    </>
  );
}

/** A button in the bar above the documents: its icon, and its word beside it where the bar has room. */
function BarBtn({
  children,
  label,
  text,
  title,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  label: string;
  /** The word shown beside the icon from a wide enough bar. Without one, the icon alone. */
  text?: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <PlainButton
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title ?? label}
      className={cn(
        "flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-control text-sm text-foreground/70 transition-[color,background-color,scale] hover:bg-hover hover:text-foreground active:scale-95 disabled:pointer-events-none disabled:opacity-30",
        text ? "px-2 @lg:pr-2.5" : "w-8",
      )}
    >
      {children}
      {text && <span className="hidden whitespace-nowrap @lg:inline">{text}</span>}
    </PlainButton>
  );
}

/** What the toolbar and the jump bar do, to whichever stack is shown. */
interface Tools {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  jump: (i: number) => void;
}

function DocumentSheet({
  doc,
  position,
  actions,
  width,
  pixelRatio,
  turn,
  selectable,
  onPages,
}: {
  doc: ViewerDocument;
  position?: SheetPosition;
  /** This document's own buttons, on its caption. Only drawn with `position`: a lone document's are in the toolbar. */
  actions?: React.ReactNode;
  width: number;
  pixelRatio: number | undefined;
  turn: number;
  selectable: boolean;
  onPages: (src: string, pages: number) => void;
}) {
  const t = useTranslations("receipt");
  const [numPages, setNumPages] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fetched = !doc.src.startsWith("blob:");
  const fileSrc = attempt && fetched ? `${doc.src}?retry=${attempt}` : doc.src;
  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };

  const isPdf = doc.mimeType === "application/pdf";

  const [ownRotation, setOwnRotation] = useState<Record<number, number>>({});
  const pageRotation = (i: number) =>
    turn !== 0 && i in ownRotation ? (ownRotation[i] + turn) % 360 : undefined;

  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const quarter = turn === 90 || turn === 270;
  const fit = natural && quarter ? Math.min(1, width / natural.h) : 1;

  useEffect(() => () => onPages(doc.src, 0), [doc.src, onPages]);

  return (
    <div className="flex w-full flex-col items-center">
      {position && <Caption position={position} actions={actions} />}
      {doc.svg ? (
        <LiveSheet svg={doc.svg} width={width} turn={turn} />
      ) : isPdf ? (
        <Document
          key={fileSrc}
          file={fileSrc}
          onLoadSuccess={({ numPages: n }) => {
            setNumPages(n);
            onPages(doc.src, n);
          }}
          loading={<PdfLoading width={width} />}
          error={<LoadFailed onRetry={retry} pdfHref={doc.src} />}
          className="flex flex-col items-center gap-2"
        >
          {Array.from({ length: numPages }, (_, i) => (
            // Marks only on a page as printed: one turned by its own rotation would need them turned the same way.
            <div key={i} className="relative">
              <Page
                pageNumber={i + 1}
                width={width}
                rotate={pageRotation(i)}
                onLoadSuccess={(page) =>
                  setOwnRotation((prev) =>
                    prev[i] === page.rotate ? prev : { ...prev, [i]: page.rotate },
                  )
                }
                devicePixelRatio={pixelRatio}
                renderTextLayer={selectable}
                renderAnnotationLayer={false}
                className="overflow-hidden rounded-mark shadow-[var(--shadow-card)] [&_.textLayer]:select-text"
                loading=""
              />
              {!pageRotation(i) && <Marks marks={doc.marks} page={i} />}
            </div>
          ))}
        </Document>
      ) : failed ? (
        <LoadFailed onRetry={retry} />
      ) : natural && quarter ? (
        <div
          className="relative shrink-0"
          style={{ width: natural.h * fit, height: natural.w * fit }}
        >
          <div
            className="absolute left-1/2 top-1/2"
            style={{
              width: natural.w * fit,
              height: natural.h * fit,
              transform: `translate(-50%, -50%) rotate(${turn}deg)`,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileSrc}
              alt={doc.filename ?? t("alt")}
              draggable={false}
              onError={() => setFailed(true)}
              className="size-full max-w-none select-none rounded-mark shadow-[var(--shadow-card)]"
            />
            <Marks marks={doc.marks} page={0} turn={turn} />
          </div>
        </div>
      ) : (
        // The marks ride the same box as the photo, so a half turn takes them along.
        <div
          className="relative inline-block max-w-full"
          style={turn ? { transform: `rotate(${turn}deg)` } : undefined}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={fileSrc}
            alt={doc.filename ?? t("alt")}
            draggable={false}
            onLoad={(e) =>
              setNatural({
                w: e.currentTarget.naturalWidth,
                h: e.currentTarget.naturalHeight,
              })
            }
            onError={() => setFailed(true)}
            className="block max-w-full select-none rounded-mark shadow-[var(--shadow-card)]"
          />
          <Marks marks={doc.marks} page={0} turn={turn} />
        </div>
      )}
    </div>
  );
}

/** A page drawn as SVG, at the width a PDF page gets. Set as markup: it comes from our own template, without script. */
function LiveSheet({ svg, width, turn }: { svg: string; width: number; turn: number }) {
  return (
    <div
      className="overflow-hidden rounded-mark bg-white shadow-[var(--shadow-card)] [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
      style={{ width, transform: turn ? `rotate(${turn}deg)` : undefined }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

function JumpOnRequest({
  request,
  onJump,
}: {
  request: { index: number; seq: number } | null;
  onJump: (i: number) => void;
}) {
  const jumpRef = useRef(onJump);
  useEffect(() => {
    jumpRef.current = onJump;
  });
  const seq = request?.seq;
  const index = request?.index;
  useEffect(() => {
    if (seq === undefined || index === undefined) return;
    jumpRef.current(index);
  }, [seq, index]);
  return null;
}

function JumpBar({
  items,
  onJump,
  register,
}: {
  items: { key: string; name: string }[];
  onJump: (i: number) => void;
  register: (set: ((i: number) => void) | null) => void;
}) {
  const t = useTranslations("receipt");
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    register(setCurrent);
    return () => register(null);
  }, [register]);
  const shown = Math.min(current, items.length - 1);

  return (
    // No safe-area inset of its own: the panel around the viewer keeps clear of the
    // home indicator already, and both counting it doubled the gap.
    <div
      className={cn(
        "absolute bottom-4 left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 rounded-panel p-1 nest-panel-1",
        FLOAT,
      )}
    >
      <ToolBtn
        label={t("previousDocument")}
        onClick={() => onJump(shown - 1)}
        disabled={shown === 0}
      >
        <IconChevronLeft className="size-4" />
      </ToolBtn>
      <label className="relative flex min-w-0">
        <span className="sr-only">{t("jumpTo")}</span>
        <select
          value={shown}
          onChange={(e) => onJump(Number(e.target.value))}
          className="h-8 max-w-64 min-w-0 cursor-pointer appearance-none truncate rounded-nested bg-transparent pl-3 pr-7 text-xs font-medium text-foreground transition-colors hover:bg-hover"
        >
          {items.map((item, i) => (
            <option key={item.key} value={i}>
              {`${i + 1}/${items.length} - ${item.name}`}
            </option>
          ))}
        </select>
        <IconChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
      </label>
      <ToolBtn
        label={t("nextDocument")}
        onClick={() => onJump(shown + 1)}
        disabled={shown === items.length - 1}
      >
        <IconChevronRight className="size-4" />
      </ToolBtn>
    </div>
  );
}

/** Rotate and download for one document, its name in the labels so a screen reader and a tooltip both say which. */
// The phone's tools: per document rotate and download, the zoom back to fit once zoomed, and what the host adds. In the
// host's bar when it gives one (ViewerBar), otherwise floating at the top right.
function PhoneMenu({
  bar,
  documents,
  docName,
  zoomed,
  onRotate,
  onDownload,
  onReset,
}: {
  bar: React.ContextType<typeof ViewerBar>;
  documents: ViewerDocument[];
  docName: (d: ViewerDocument, i: number) => string;
  zoomed: boolean;
  onRotate: (d: ViewerDocument) => void;
  onDownload: (d: ViewerDocument) => void;
  onReset: () => void;
}) {
  const t = useTranslations("receipt");
  const menu = (
    <Menu
      label={t("more")}
      align="end"
      trigger={<IconDots className="size-4" />}
      triggerClassName={cn(
        "flex size-9 items-center justify-center rounded-nested text-muted transition-colors hover:bg-hover hover:text-foreground",
        !bar?.slot && FLOAT,
      )}
    >
      {documents.map((d, i) => (
        <Fragment key={d.src}>
          {documents.length > 1 && (
            <>
              {i > 0 && <MenuSeparator />}
              <MenuLabel>{docName(d, i)}</MenuLabel>
            </>
          )}
          <MenuItem onClick={() => onRotate(d)}>
            <RotateIcon />
            {t("rotate")}
          </MenuItem>
          <MenuItem onClick={() => onDownload(d)}>
            <IconDownload className="size-4" />
            {t("download")}
          </MenuItem>
        </Fragment>
      ))}
      {zoomed && (
        <>
          <MenuSeparator />
          <MenuItem onClick={onReset}>
            <ResetIcon />
            {t("resetZoom")}
          </MenuItem>
        </>
      )}
      {bar?.items && (
        <>
          <MenuSeparator />
          {bar.items}
        </>
      )}
    </Menu>
  );
  return bar?.slot ? (
    createPortal(menu, bar.slot)
  ) : (
    <div className="absolute right-2 top-2 z-10">{menu}</div>
  );
}

function DocumentActions({
  name,
  onRotate,
  onDownload,
  compact,
}: {
  name: string;
  onRotate: () => void;
  onDownload: () => void;
  compact?: boolean;
}) {
  const t = useTranslations("receipt");
  return (
    <>
      <ToolBtn label={t("rotateDoc", { name })} onClick={onRotate} compact={compact}>
        <RotateIcon />
      </ToolBtn>
      <ToolBtn label={t("downloadDoc", { name })} onClick={onDownload} compact={compact}>
        <IconDownload className="size-4" />
      </ToolBtn>
    </>
  );
}

function ToolBtn({
  children,
  label,
  title,
  onClick,
  disabled,
  compact,
}: {
  children: React.ReactNode;
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  /** Smaller, on a document's caption. */
  compact?: boolean;
}) {
  return (
    <PlainButton
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title ?? label}
      className={cn(
        "flex items-center justify-center rounded-nested text-foreground/60 transition-[color,background-color,scale] hover:bg-hover hover:text-foreground active:scale-90 disabled:pointer-events-none disabled:opacity-30",
        compact ? "size-6" : "size-8",
      )}
    >
      {children}
    </PlainButton>
  );
}

const ResetIcon = () => (
  <svg
    viewBox="0 0 24 24"
    className="size-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);

const RotateIcon = () => (
  <svg
    viewBox="0 0 24 24"
    className="size-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M12 5H6a2 2 0 0 0-2 2v3" />
    <path d="m9 8 3-3-3-3" />
    <path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
  </svg>
);

const ExpandIcon = () => (
  <svg
    viewBox="0 0 24 24"
    className="size-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3" />
  </svg>
);

const CloseIcon = () => (
  <svg
    viewBox="0 0 24 24"
    className="size-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);
