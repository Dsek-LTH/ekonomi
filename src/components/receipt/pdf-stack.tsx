"use client";

/**
 * A stack of PDFs, drawn the way Firefox draws one: pdf.js's own page views (PDFPageView) in a box that scrolls.
 *
 * Zoom changes the pages' size, not a transform over them. While a pinch or a trackpad zoom is under way the canvas
 * already drawn is stretched to the new size, and once it stops each page in view is drawn again at the size it is
 * shown. Zoomed in far, a page is no longer drawn whole at that size: pdf.js keeps a coarser canvas of the whole page
 * and draws the part in view, sharp, on top of it (its detail canvas). So the page is never blank while it is drawn,
 * however far it is zoomed, and a canvas never grows past what a phone allows.
 *
 * pdf.js's PDFViewer would do the scrolling too, but it holds one document. This is a small stand-in for it: it
 * decides which page is drawn next (the ones in view, then their detail, then the ones just out of view), and keeps
 * only so many pages drawn.
 *
 * Photos and pages drawn in the browser (a document with `svg`) are shown by the other stack in
 * receipt-viewer-impl.tsx.
 */
import { useEffect, useImperativeHandle, useRef, useState } from "react";
// The core library first: the page views below read it from globalThis.pdfjsLib, which it sets as it loads.
import {
  AnnotationMode,
  getDocument,
  PixelsPerInch,
  RenderingCancelledException,
  type PDFPageProxy,
} from "pdfjs-dist";
import { EventBus, GenericL10n, PDFPageView, RenderingStates } from "pdfjs-dist/web/pdf_viewer.mjs";
import "react-pdf/dist/Page/TextLayer.css";
import "./pdf-pages.css";
import { cn } from "@/lib/ui/utils";
import {
  Caption,
  LoadFailed,
  Marks,
  PdfLoading,
  TEXT_SELECTOR,
  layoutFor,
  type SheetPosition,
  type ViewerDocument,
} from "./viewer-parts";

/** What the viewer's tools do to the stack. */
export interface StackControl {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  /** Scroll document `i` to the top. */
  jump: (i: number) => void;
  /** Scroll `el` into sight, if it is not in sight already. */
  reveal: (el: Element) => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 10;
/** One press of zoom in or out, and a double click. */
const ZOOM_STEP = 1.5;
/** A double tap on a phone zooms to this, and back. */
const TAP_ZOOM = 2.5;
/** How long after the last move of a pinch the pages are drawn again at their new size. */
const GESTURE_SETTLE_MS = 180;
/** Given to pdf.js while a pinch is under way: it stretches what it has drawn and draws nothing new. */
const GESTURE_DELAY = 400;
const RESIZE_SETTLE_MS = 180;
const JUMP_MS = 300;
/** Where a document's top lands when jumped to. */
const JUMP_GAP = 12;

/** Until when a scroll that a jump starts is not taken as the reader moving to another document. */
const quietUntil = () => Date.now() + JUMP_MS + 100;
/** Pages drawn and kept: more than this, and the ones furthest out of view are let go (drawn again when back). */
const KEEP_DRAWN = 12;

type View = InstanceType<typeof PDFPageView>;

interface Entry {
  view: View;
  pdfPage: PDFPageProxy;
  src: string;
  page: number;
}

// One for every page: without it, each page view builds its own, strings and all. It only names the page region.
let sharedL10n: InstanceType<typeof GenericL10n> | null = null;
const l10n = () => (sharedL10n ??= new GenericL10n(undefined));

type Anchor = { el: HTMLElement; fx: number; fy: number } | null;

/**
 * What draws the stack's pages and zooms them: a small stand-in for pdf.js's PDFViewer. It decides which page is drawn
 * next (the ones in view, then their detail, then the ones just out of view), one at a time, and keeps only so many
 * drawn. Held once per stack; its methods are bound, so they can be handed out as they are.
 */
class StackEngine {
  zoom = 1;
  private el: HTMLDivElement | null = null;
  private entries = new Map<View, Entry>();
  private fitWidth = 600;
  private turns: Record<string, number> = {};
  private order = new Map<string, number>();
  private onZoom: (zoom: number) => void = () => {};
  private gesture = false;
  private busy = false;
  private frame = 0;
  private settle: ReturnType<typeof setTimeout> | undefined;

  attach(el: HTMLDivElement | null) {
    this.el = el;
  }

  detach() {
    this.el = null;
    cancelAnimationFrame(this.frame);
    clearTimeout(this.settle);
  }

  follow(onZoom: (zoom: number) => void, srcs: string[]) {
    this.onZoom = onZoom;
    this.order = new Map(srcs.map((src, i) => [src, i]));
  }

  private turnOf(e: Entry) {
    return this.turns[e.src] ?? 0;
  }

  /** The scale at which the page is the opening width wide as it is turned, times the zoom. */
  scaleOf = (pdfPage: PDFPageProxy, turn: number) => {
    const vp = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + turn) % 360 });
    return (this.fitWidth / (vp.width * PixelsPerInch.PDF_TO_CSS_UNITS)) * this.zoom;
  };

  register = (entry: Entry) => {
    this.entries.set(entry.view, entry);
    entry.view.update({
      scale: this.scaleOf(entry.pdfPage, this.turnOf(entry)),
      rotation: this.turnOf(entry),
    });
    this.schedule();
    return () => {
      this.entries.delete(entry.view);
    };
  };

  schedule = () => {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(this.pump);
  };

  /** Draw the next thing that most wants drawing, one at a time, until nothing does. */
  private pump = () => {
    const sc = this.el;
    if (this.busy || !sc) return;
    const vr = sc.getBoundingClientRect();
    const all = [...this.entries.values()].sort(
      (a, b) => (this.order.get(a.src) ?? 0) - (this.order.get(b.src) ?? 0) || a.page - b.page,
    );
    const visible: Entry[] = [];
    const near: Entry[] = [];
    for (const e of all) {
      const r = e.view.div.getBoundingClientRect();
      const inView =
        r.bottom > vr.top && r.top < vr.bottom && r.right > vr.left && r.left < vr.right;
      if (inView) {
        const whole =
          r.top >= vr.top && r.bottom <= vr.bottom && r.left >= vr.left && r.right <= vr.right;
        // The part in view, in the page's own pixels, for its detail canvas.
        e.view.updateVisibleArea(
          whole
            ? null
            : {
                minX: Math.max(0, vr.left - r.left),
                minY: Math.max(0, vr.top - r.top),
                maxX: Math.min(r.width, vr.right - r.left),
                maxY: Math.min(r.height, vr.bottom - r.top),
              },
        );
        visible.push(e);
      } else {
        e.view.updateVisibleArea(null);
        if (r.bottom > vr.top - vr.height && r.top < vr.bottom + vr.height) near.push(e);
      }
    }

    const initial = (v: { renderingState: number } | null | undefined) =>
      v?.renderingState === RenderingStates.INITIAL;
    const next: { draw: () => Promise<unknown> | undefined } | undefined =
      visible.find((e) => initial(e.view))?.view ??
      // No detail while a pinch is under way: it would be drawn for a size the page is about to leave.
      (this.gesture ? undefined : visible.map((e) => e.view.detailView).find((d) => initial(d))) ??
      near.find((e) => initial(e.view))?.view;

    if (!next) {
      // Let go of the pages furthest from view once more are drawn than are worth keeping.
      const drawn = all.filter((e) => e.view.renderingState === RenderingStates.FINISHED);
      const first = visible.length ? all.indexOf(visible[0]!) : 0;
      const keep = new Set([...visible, ...near]);
      const spare = drawn
        .filter((e) => !keep.has(e))
        .sort((a, b) => Math.abs(all.indexOf(b) - first) - Math.abs(all.indexOf(a) - first));
      for (const e of spare.slice(0, Math.max(0, drawn.length - Math.max(KEEP_DRAWN, keep.size)))) {
        e.view.reset();
      }
      return;
    }
    this.busy = true;
    Promise.resolve(next.draw())
      .catch((err: unknown) => {
        if (!(err instanceof RenderingCancelledException)) console.error(err);
      })
      .finally(() => {
        this.busy = false;
        this.schedule();
      });
  };

  /** Size every page for the zoom and the turns. In a pinch, pdf.js only stretches what it has drawn. */
  private scaleAll(stretch: boolean) {
    for (const e of this.entries.values()) {
      e.view.update({
        scale: this.scaleOf(e.pdfPage, this.turnOf(e)),
        rotation: this.turnOf(e),
        drawingDelay: stretch ? GESTURE_DELAY : -1,
      });
    }
  }

  /** Where a point on screen is on the page under it (or the nearest page), as shares of the page. */
  anchorAt(x: number, y: number): Anchor {
    let best: Anchor = null;
    let bestDist = Infinity;
    for (const e of this.entries.values()) {
      const r = e.view.div.getBoundingClientRect();
      if (!r.height) continue;
      const dist = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = { el: e.view.div, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
      }
    }
    return best;
  }

  /** Put the anchor back under the point it was under, after the pages changed size. */
  private pin(anchor: Anchor, x: number, y: number) {
    const sc = this.el;
    if (!anchor || !sc) return;
    const r = anchor.el.getBoundingClientRect();
    sc.scrollLeft += r.left + anchor.fx * r.width - x;
    sc.scrollTop += r.top + anchor.fy * r.height - y;
  }

  private settled() {
    clearTimeout(this.settle);
    this.settle = setTimeout(
      () => {
        if (this.gesture) {
          this.gesture = false;
          this.scaleAll(false);
        }
        this.onZoom(this.zoom);
        this.schedule();
      },
      this.gesture ? GESTURE_SETTLE_MS : 0,
    );
  }

  /**
   * Zoom to `next` about a point on screen (the middle of the view without one): what is under it stays under it.
   * `inGesture` for a pinch, a trackpad or ctrl and the wheel, where the zoom changes every frame.
   */
  zoomTo = (next: number, at?: { x: number; y: number }, inGesture = false, anchor?: Anchor) => {
    const sc = this.el;
    if (!sc) return;
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const vr = sc.getBoundingClientRect();
    const x = at?.x ?? vr.left + vr.width / 2;
    const y = at?.y ?? vr.top + vr.height / 2;
    const held = anchor ?? this.anchorAt(x, y);
    if (inGesture) this.gesture = true;
    if (Math.abs(z - this.zoom) > 1e-4) {
      this.zoom = z;
      this.scaleAll(inGesture);
    }
    this.pin(held, x, y);
    this.settled();
    this.schedule();
  };

  /** A new opening width or new turns: every page takes its new size, about the top of the view. */
  relayout(fitWidth: number, turns: Record<string, number>) {
    this.fitWidth = fitWidth;
    this.turns = turns;
    const sc = this.el;
    if (!sc || this.entries.size === 0) return;
    const vr = sc.getBoundingClientRect();
    const x = vr.left + vr.width / 2;
    const held = this.anchorAt(x, vr.top);
    this.scaleAll(false);
    this.pin(held, x, vr.top);
    this.schedule();
  }
}

export function PdfStack({
  documents,
  phone,
  coarse,
  turns,
  ctlRef,
  stackClassName,
  position,
  actions,
  sheetRef,
  onZoom,
  onPages,
  jumpQuiet,
}: {
  documents: ViewerDocument[];
  phone: boolean;
  coarse: boolean;
  turns: Record<string, number>;
  ctlRef: React.Ref<StackControl>;
  /** Room above and below the stack. */
  stackClassName?: string;
  position: (d: ViewerDocument, i: number) => SheetPosition | undefined;
  actions: (d: ViewerDocument, i: number) => React.ReactNode;
  sheetRef: (i: number, el: HTMLDivElement | null) => void;
  /** The zoom, once it has settled. 1 is the page at its opening width. */
  onZoom: (zoom: number) => void;
  onPages: (src: string, pages: number) => void;
  /** Until when the viewer should not take a scroll as the reader moving to another document. */
  jumpQuiet: React.RefObject<number>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [eventBus] = useState(() => new EventBus());

  // The width the pages open at, measured on the box that scrolls (inside its scrollbar, where there is one) and
  // settled: every value it takes draws every page in view again.
  const [viewWidth, setViewWidth] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let measured = false;
    const ro = new ResizeObserver(() => {
      if (!measured) {
        measured = true;
        setViewWidth(el.clientWidth);
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => setViewWidth(el.clientWidth), RESIZE_SETTLE_MS);
    });
    ro.observe(el);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, []);
  const { inset, pageWidth } = layoutFor(viewWidth, phone);

  // The drawing loop and the zoom, outside React: they run in listeners and between frames, never in a render.
  const [engine] = useState(() => new StackEngine());
  useEffect(() => {
    engine.attach(scrollRef.current);
    return () => engine.detach();
  }, [engine]);
  useEffect(() => {
    engine.follow(
      onZoom,
      documents.map((d) => d.src),
    );
  });
  // A new opening width (the panel resized) or a turn: the pages take their new size about the top of the view.
  useEffect(() => engine.relayout(pageWidth, turns), [engine, pageWidth, turns]);

  useImperativeHandle(ctlRef, () => ({
    zoomIn: () => engine.zoomTo(engine.zoom * ZOOM_STEP),
    zoomOut: () => engine.zoomTo(engine.zoom / ZOOM_STEP),
    reset: () => engine.zoomTo(1),
    jump: (i) => {
      const sc = scrollRef.current;
      const sheet = sc?.querySelector(`[data-sheet="${i}"]`);
      if (!sc || !sheet) return;
      jumpQuiet.current = quietUntil();
      const top =
        sc.scrollTop +
        sheet.getBoundingClientRect().top -
        sc.getBoundingClientRect().top -
        JUMP_GAP;
      sc.scrollTo({ top, behavior: "smooth" });
    },
    reveal: (el) => {
      const sc = scrollRef.current;
      if (!sc) return;
      const box = el.getBoundingClientRect();
      const view = sc.getBoundingClientRect();
      const inSight =
        box.top >= view.top &&
        box.bottom <= view.bottom &&
        box.left >= view.left &&
        box.right <= view.right;
      if (inSight) return;
      jumpQuiet.current = quietUntil();
      sc.scrollBy({
        top: box.top + box.height / 2 - (view.top + view.bottom) / 2,
        left: box.left + box.width / 2 - (view.left + view.right) / 2,
        behavior: "smooth",
      });
    },
  }));

  // Pinch on a touch screen, ctrl (or ⌘) and the wheel, which is also how Chrome and Firefox give a trackpad's
  // pinch, and Safari's own gesture events for the trackpad. Not as React props: these must be able to stop the
  // browser zooming the whole page, which a passive listener cannot.
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const d = Math.max(-50, Math.min(50, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      engine.zoomTo(engine.zoom * Math.exp(-d * 0.01), { x: e.clientX, y: e.clientY }, true);
    };

    let pinch: { d0: number; z0: number; anchor: Anchor } | null = null;
    const spread = (t: TouchList) => {
      const a = t[0]!;
      const b = t[1]!;
      return {
        d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
      };
    };
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const s = spread(e.touches);
      pinch = { d0: s.d || 1, z0: engine.zoom, anchor: engine.anchorAt(s.x, s.y) };
    };
    const touchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const s = spread(e.touches);
      // The point between the fingers keeps hold of the page, so moving them pans as well.
      engine.zoomTo((pinch.z0 * s.d) / pinch.d0, { x: s.x, y: s.y }, true, pinch.anchor);
    };
    const touchEnd = (e: TouchEvent) => {
      if (pinch && e.touches.length < 2) pinch = null;
    };

    let g0 = 1;
    const gestureStart = (e: Event) => {
      e.preventDefault();
      g0 = engine.zoom;
    };
    const gestureChange = (e: Event) => {
      e.preventDefault();
      // On a touch screen the touches above have it already.
      if (coarse) return;
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      engine.zoomTo(g0 * g.scale, { x: g.clientX, y: g.clientY }, true);
    };

    sc.addEventListener("wheel", wheel, { passive: false });
    sc.addEventListener("touchstart", touchStart, { passive: true });
    sc.addEventListener("touchmove", touchMove, { passive: false });
    sc.addEventListener("touchend", touchEnd);
    sc.addEventListener("touchcancel", touchEnd);
    sc.addEventListener("gesturestart", gestureStart);
    sc.addEventListener("gesturechange", gestureChange);
    return () => {
      sc.removeEventListener("wheel", wheel);
      sc.removeEventListener("touchstart", touchStart);
      sc.removeEventListener("touchmove", touchMove);
      sc.removeEventListener("touchend", touchEnd);
      sc.removeEventListener("touchcancel", touchEnd);
      sc.removeEventListener("gesturestart", gestureStart);
      sc.removeEventListener("gesturechange", gestureChange);
    };
  }, [coarse, engine]);

  // With a mouse the page is dragged to move it, as before, except where that selects text or presses a button.
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest(`${TEXT_SELECTOR}, button`)) return;
    const sc = e.currentTarget;
    drag.current = { x: e.clientX, y: e.clientY, left: sc.scrollLeft, top: sc.scrollTop };
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      sc.scrollLeft = d.left - (ev.clientX - d.x);
      sc.scrollTop = d.top - (ev.clientY - d.y);
    };
    const stop = () => {
      drag.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  // A double click zooms in where it is. A double tap goes in and back out, as a photo does.
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const tap = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    const prev = lastTap.current;
    const now = Date.now();
    if (prev && now - prev.t < 300 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 30) {
      lastTap.current = null;
      engine.zoomTo(engine.zoom > 1.05 ? 1 : TAP_ZOOM, { x: e.clientX, y: e.clientY });
      return;
    }
    lastTap.current = { t: now, x: e.clientX, y: e.clientY };
  };
  const doubleClick = (e: React.MouseEvent) => {
    if (coarse) return;
    if (e.target instanceof Element && e.target.closest(`${TEXT_SELECTOR}, button`)) return;
    engine.zoomTo(engine.zoom * ZOOM_STEP, { x: e.clientX, y: e.clientY });
  };

  const padding = 8 + Math.max(0, (inset - 24) / 2);

  return (
    <div
      ref={scrollRef}
      onScroll={engine.schedule}
      onPointerDown={startDrag}
      onPointerUp={tap}
      onDoubleClick={doubleClick}
      // Moving with one finger is the browser's own scroll. Two are a pinch, which is ours.
      style={{ touchAction: "pan-x pan-y" }}
      className="pdf-stack absolute inset-0 overflow-auto overscroll-contain"
    >
      <div
        className={cn(
          "flex min-h-full w-max min-w-full flex-col items-center justify-center gap-10 py-2",
          stackClassName,
        )}
        style={{ paddingInline: padding }}
      >
        {viewWidth > 0 &&
          documents.map((d, i) => {
            const pos = position(d, i);
            return (
              <div
                key={d.src}
                ref={(el) => sheetRef(i, el)}
                data-sheet={i}
                className="flex w-full flex-col items-center"
              >
                {pos && (
                  // Held in view across the panel when the pages are zoomed wider than it.
                  <Caption
                    position={pos}
                    actions={actions(d, i)}
                    className="sticky"
                    style={{
                      width: pageWidth,
                      left: Math.max(padding, (viewWidth - pageWidth) / 2),
                    }}
                  />
                )}
                <PdfSheet
                  doc={d}
                  width={pageWidth}
                  turn={turns[d.src] ?? 0}
                  selectable={!coarse}
                  maxCanvasPixels={coarse ? 2 ** 22 : 2 ** 24}
                  eventBus={eventBus}
                  scaleOf={engine.scaleOf}
                  register={engine.register}
                  onPages={onPages}
                />
              </div>
            );
          })}
      </div>
    </div>
  );
}

interface SheetProps {
  doc: ViewerDocument;
  /** The width the pages open at, for the blank page shown while the file loads. */
  width: number;
  turn: number;
  selectable: boolean;
  maxCanvasPixels: number;
  eventBus: InstanceType<typeof EventBus>;
  scaleOf: (pdfPage: PDFPageProxy, turn: number) => number;
  register: (entry: Entry) => () => void;
  onPages: (src: string, pages: number) => void;
}

/** One PDF of the stack. A failed load is tried again under a new address, so no cached failure answers it. */
function PdfSheet(props: SheetProps) {
  const [attempt, setAttempt] = useState(0);
  const { doc } = props;
  const fetched = !doc.src.startsWith("blob:");
  const fileSrc = attempt && fetched ? `${doc.src}?retry=${attempt}` : doc.src;
  return (
    <PdfDocument
      key={fileSrc}
      {...props}
      fileSrc={fileSrc}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

function PdfDocument({
  doc,
  fileSrc,
  onRetry,
  onPages,
  ...page
}: SheetProps & { fileSrc: string; onRetry: () => void }) {
  const [pages, setPages] = useState<PDFPageProxy[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const task = getDocument(fileSrc);
    let live = true;
    task.promise
      .then((pdf) =>
        Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1))),
      )
      .then((loaded) => {
        if (!live) return;
        setPages(loaded);
        onPages(doc.src, loaded.length);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      void task.destroy();
    };
  }, [fileSrc, doc.src, onPages]);

  useEffect(() => () => onPages(doc.src, 0), [doc.src, onPages]);

  if (failed) return <LoadFailed onRetry={onRetry} pdfHref={doc.src} />;
  if (!pages) return <PdfLoading width={page.width} />;
  return (
    <div className="flex flex-col items-center gap-2">
      {pages.map((p, i) => (
        <PdfPage key={i} pdfPage={p} index={i} src={doc.src} {...page}>
          {/* Marks only on a page as printed: one turned would need them turned the same way. */}
          {page.turn === 0 && <Marks marks={doc.marks} page={i} />}
        </PdfPage>
      ))}
    </div>
  );
}

/**
 * One page: pdf.js's page view in a box of ours. The marks lie over it in that box, beside the page's own element
 * and not in it: pdf.js clears what it does not know from the page whenever it draws it afresh.
 */
function PdfPage({
  pdfPage,
  index,
  src,
  selectable,
  maxCanvasPixels,
  eventBus,
  scaleOf,
  register,
  turn,
  children,
}: Omit<SheetProps, "doc" | "onPages"> & {
  pdfPage: PDFPageProxy;
  index: number;
  src: string;
  children?: React.ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  // The turn it is first drawn at. Later turns reach the page view through the stack, which sizes every page at once.
  const firstTurn = useRef(turn);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const scale = scaleOf(pdfPage, firstTurn.current);
    const view = new PDFPageView({
      container: el,
      eventBus,
      id: index + 1,
      scale,
      defaultViewport: pdfPage.getViewport({ scale: scale * PixelsPerInch.PDF_TO_CSS_UNITS }),
      textLayerMode: selectable ? 1 : 0,
      annotationMode: AnnotationMode.DISABLE,
      maxCanvasPixels,
      enableDetailCanvas: true,
      l10n: l10n(),
    });
    view.setPdfPage(pdfPage);
    const unregister = register({ view, pdfPage, src, page: index });
    return () => {
      unregister();
      view.destroy();
      el.replaceChildren();
    };
  }, [pdfPage, index, src, selectable, maxCanvasPixels, eventBus, scaleOf, register]);

  return (
    <div className="relative w-fit">
      <div ref={host} />
      {children}
    </div>
  );
}
