"use client";

// Loaded client-only (via the dynamic wrapper in receipt-viewer.tsx) because pdf.js
// touches browser globals such as DOMMatrix at import time and can't be evaluated
// during SSR.
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import {
  TransformWrapper,
  TransformComponent,
  type ReactZoomPanPinchContentRef,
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
import { Spinner } from "@/components/ui/spinner";
import { useFocusTrap } from "@/lib/ui/focus-trap";
import { useMediaQuery, usePhone } from "@/lib/ui/media";
import { cn } from "@/lib/ui/utils";
import { Button, PlainButton } from "@/components/ui/button";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { ViewerBar } from "./viewer-bar";

// The worker is resolved through the bundler so it always matches the installed pdfjs-dist.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const TEXT_SELECTOR = ".textLayer span";
const TEXT_EXCLUDE = "textLayer span";

const RESIZE_SETTLE_MS = 180;

const ZOOM_SETTLE_MS = 300;

/** Mobile Safari refuses a canvas over 16.7M pixels outright, which is the number this has to stay under. */
const MAX_CANVAS_WIDTH = 3200;

const JUMP_MS = 300;

const JUMP_TOP = 52;

export interface ViewerDocument {
  src: string;
  mimeType: string;
  filename?: string;
  label?: string;
  /** The page drawn in the browser (components/typst), shown in place of `src` while it is set. Swapped in place on
   * every change, with the sheet kept, so the scroll and zoom stay where they were. */
  svg?: string;
  /** Boxes drawn over the document, to show where something on it is (the delivery sheet's receipt lines). */
  marks?: ViewerMark[];
}

/**
 * A box over a page: its page (from 0) and its corners as shares of the page's width and height, from the top left of
 * the page as it is printed. Drawn inside what is rotated, so it turns and zooms with the page.
 */
export interface ViewerMark {
  key: string;
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Any CSS colour. */
  color: string;
  /** Picked out: the others fade while one is. */
  strong?: boolean;
  /** Called as the pointer goes onto the mark and off it, to pick out what it stands for. */
  onHover?: (over: boolean) => void;
  /**
   * The outline of each printed line it covers, top to bottom: the top and bottom edges of its words, left to right,
   * in the same shares. The mark is turned and sheared to lie as they do. Without them it is the box.
   */
  rows?: { top: [number, number][]; bottom: [number, number][] }[];
}

/**
 * Boxes that overlap a neighbour above or below (lines printed close, or a box a little generous) are cut where they
 * meet, halfway through the overlap, so each line's box stands apart. A small gap is kept between them.
 */
function apart(marks: ViewerMark[]): ViewerMark[] {
  const out = marks.map((m) => ({ ...m })).sort((a, b) => a.y0 - b.y0);
  const gap = 0.0015;
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i]!;
      const b = out[j]!;
      const sideBySide = a.x1 <= b.x0 || b.x1 <= a.x0;
      if (sideBySide || b.y0 >= a.y1) continue;
      const mid = (b.y0 + Math.min(a.y1, b.y1)) / 2;
      a.y1 = Math.max(a.y0, mid - gap / 2);
      b.y0 = Math.min(b.y1, mid + gap / 2);
    }
  }
  return out;
}

// A little room round the text, so the frame does not cut through its letters. In shares of the page: more along the
// line, where there is room, than across it, where the next line is.
const PAD_ALONG = 0.006;
const PAD_ACROSS = 0.003;

type Pt = [number, number];

/** Pans the viewer to show an element that is out of sight, as a document jump does. Given by the viewer to its marks. */
const RevealContext = createContext<((el: Element) => void) | null>(null);

/** A mark's printed lines, or its box as one line when it has none (a PDF's, whose lines are straight). */
function rowsOf(m: ViewerMark): NonNullable<ViewerMark["rows"]> {
  return m.rows?.length
    ? m.rows
    : [
        {
          top: [
            [m.x0, m.y0],
            [m.x1, m.y0],
          ],
          bottom: [
            [m.x0, m.y1],
            [m.x1, m.y1],
          ],
        },
      ];
}

function median(xs: number[]): number {
  const sorted = [...xs].sort((p, q) => p - q);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * The way the text lies on the page: the direction of its lines (each line's first word to its last) and of its
 * letters' upright (each word's left edge, top to bottom). The median over every line of every mark, so one odd line
 * does not tilt them. Level and upright on a PDF.
 */
function axesOf(marks: ViewerMark[]): { along: Pt; across: Pt } {
  const rows = marks.flatMap(rowsOf);
  const angle = (from: Pt, to: Pt) => Math.atan2(to[1] - from[1], to[0] - from[0]);
  const alongAngle = median(rows.map((r) => angle(r.top[0]!, r.top[r.top.length - 1]!)));
  const acrossAngle = median(rows.flatMap((r) => r.top.map((t, i) => angle(t, r.bottom[i]!))));
  const along: Pt = [Math.cos(alongAngle), Math.sin(alongAngle)];
  const across: Pt = [Math.cos(acrossAngle), Math.sin(acrossAngle)];
  // Two directions near parallel are a misread: level and upright.
  if (Math.abs(along[0] * across[1] - along[1] * across[0]) < 0.2) {
    return { along: [1, 0], across: [0, 1] };
  }
  return { along, across };
}

/** Whether `p` is inside the four-cornered `q` (corners in order round it): on the same side of every edge. */
function inside(p: Pt, q: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < q.length; i++) {
    const [x0, y0] = q[i]!;
    const [x1, y1] = q[(i + 1) % q.length]!;
    const cross = (x1 - x0) * (p[1] - y0) - (y1 - y0) * (p[0] - x0);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/**
 * Where a pointer is on a page, as shares of it from its top left as printed: the page's box on screen holds the zoom
 * (a transform on an ancestor) and the turn, and both are taken back out. `turn` is the page's own CSS rotation.
 */
function onPage(el: HTMLElement, turn: number, clientX: number, clientY: number): Pt {
  const rect = el.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const scale = rect.width / (turn % 180 === 0 ? w : h);
  const dx = (clientX - (rect.left + rect.width / 2)) / scale;
  const dy = (clientY - (rect.top + rect.height / 2)) / scale;
  const rad = (-turn * Math.PI) / 180;
  const x = dx * Math.cos(rad) - dy * Math.sin(rad);
  const y = dx * Math.sin(rad) + dy * Math.cos(rad);
  return [(x + w / 2) / w, (y + h / 2) / h];
}

/**
 * The marks on one page, each drawn as a rectangle turned and sheared as the text lies (`axesOf`), so on a photo taken
 * askew the frames run along the printed lines. Each frame holds every corner of its words. Frames that overlap a
 * neighbour across the lines are cut halfway through the overlap (`apart`, in the frames' own terms), so each stands
 * apart.
 *
 * The frames take no pointer themselves, so the page is read, selected and dragged as without them. Which one the
 * pointer is over is worked out here instead: the pointer's place on the page (`onPage`) against the very corners
 * drawn. A browser's own hit test of shapes over a PDF's text layer, inside the zoom's transform, need not agree with
 * what it draws.
 */
function Marks({ marks, page, turn = 0 }: { marks?: ViewerMark[]; page: number; turn?: number }) {
  const here = marks?.filter((m) => m.page === page) ?? [];
  const svgRef = useRef<SVGSVGElement>(null);
  // The frames as last drawn and the one under the pointer, for the listener, which outlives a render.
  const drawn = useRef<{ mark: ViewerMark; corners: Pt[] }[]>([]);
  const over = useRef<ViewerMark | null>(null);
  const turnRef = useRef(turn);
  // The latest, for the effect below, which runs only when the picked mark changes: the viewer gives a new function
  // on every render, and one pan started again and again would never arrive.
  const revealNow = useContext(RevealContext);
  const reveal = useRef(revealNow);
  const shapes = useRef(new Map<string, SVGPolygonElement>());

  const { along, across } = here.length
    ? axesOf(here)
    : { along: [1, 0] as Pt, across: [0, 1] as Pt };
  const det = along[0] * across[1] - along[1] * across[0];
  // A point in the frames' terms (how far along the lines, how far across them) and back.
  const into = ([x, y]: Pt): Pt => [
    (x * across[1] - y * across[0]) / det,
    (y * along[0] - x * along[1]) / det,
  ];
  const back = (a: number, b: number): Pt => [
    a * along[0] + b * across[0],
    a * along[1] + b * across[1],
  ];
  const frames = apart(
    here.map((m) => {
      const coords = rowsOf(m)
        .flatMap((r) => [...r.top, ...r.bottom])
        .map(into);
      return {
        ...m,
        x0: Math.min(...coords.map((c) => c[0])) - PAD_ALONG,
        x1: Math.max(...coords.map((c) => c[0])) + PAD_ALONG,
        y0: Math.min(...coords.map((c) => c[1])) - PAD_ACROSS,
        y1: Math.max(...coords.map((c) => c[1])) + PAD_ACROSS,
      };
    }),
  ).map((f) => ({
    frame: f,
    corners: [back(f.x0, f.y0), back(f.x1, f.y0), back(f.x1, f.y1), back(f.x0, f.y1)],
  }));

  useEffect(() => {
    drawn.current = frames.map((f) => ({ mark: f.frame, corners: f.corners }));
    turnRef.current = turn;
    reveal.current = revealNow;
  });

  const hovers = here.some((m) => m.onHover);
  useEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el || !hovers) return;
    const set = (next: ViewerMark | null) => {
      if (next?.key === over.current?.key) return;
      over.current?.onHover?.(false);
      over.current = next;
      next?.onHover?.(true);
    };
    const move = (e: PointerEvent) => {
      const p = onPage(el, turnRef.current, e.clientX, e.clientY);
      set(drawn.current.find((f) => f.mark.onHover && inside(p, f.corners))?.mark ?? null);
    };
    const leave = () => set(null);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      set(null);
    };
  }, [hovers]);

  // A mark picked out from elsewhere (its row on the sheet pointed at) is brought into sight. One picked out by the
  // pointer on the receipt is in sight already, and moving the page under the pointer would pick another.
  const strongKey = here.find((m) => m.strong)?.key;
  useEffect(() => {
    if (!strongKey || over.current?.key === strongKey) return;
    const el = shapes.current.get(strongKey);
    if (el) reveal.current?.(el);
  }, [strongKey]);

  if (here.length === 0) return null;
  const picked = here.some((m) => m.strong);
  return (
    <svg
      ref={svgRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
    >
      {frames.map(({ frame: f, corners }) => (
        <polygon
          key={f.key}
          ref={(el) => {
            if (el) shapes.current.set(f.key, el);
            else shapes.current.delete(f.key);
          }}
          points={corners.map(([x, y]) => `${x},${y}`).join(" ")}
          className="transition-opacity"
          // A wash of colour with no edge, like a highlighter, so the text under it reads as before.
          style={{
            fill: `color-mix(in srgb, ${f.color} ${f.strong ? 45 : 25}%, transparent)`,
            opacity: picked && !f.strong ? 0.35 : 1,
          }}
        />
      ))}
    </svg>
  );
}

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
    jumpQuiet.current = Date.now() + JUMP_MS + 100;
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
    jumpQuiet.current = Date.now() + JUMP_MS + 100;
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

  const pdfWidth = width ? Math.min(width - 24, 1100) : 600;

  const pixelRatio = useMemo(() => {
    if (!anyPdf || !pdfWidth) return undefined;
    const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
    const base = coarse ? Math.min(dpr, 2) : Math.max(2, dpr);
    const share = Math.max(base, MAX_CANVAS_WIDTH / pdfWidth / Math.sqrt(Math.max(1, totalPages)));
    return Math.max(1, Math.min(base * zoom, share));
  }, [anyPdf, pdfWidth, zoom, totalPages, coarse]);

  if (documents.length === 0) return null;

  const content = (
    <TransformWrapper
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
          {phone ? (
            <PhoneMenu
              bar={bar}
              documents={documents}
              docName={docName}
              zoomed={zoom !== 1}
              onRotate={rotate}
              onDownload={download}
              onReset={() => ctl.resetTransform()}
            />
          ) : (
            /* 32px tall, as the panel's own buttons at its top left (FLOATING in receipt-panel.tsx), so the two line up. */
            <div className="absolute right-2 top-2 z-10 flex h-8 items-center gap-0.5 rounded-control border border-border bg-background/90 px-0.5 shadow-sm backdrop-blur">
              <ToolBtn label={t("zoomOut")} onClick={() => ctl.zoomOut()}>
                <IconMinus className="size-4" />
              </ToolBtn>
              <ToolBtn label={t("zoomIn")} onClick={() => ctl.zoomIn()}>
                <IconPlus className="size-4" />
              </ToolBtn>
              <ToolBtn label={t("reset")} onClick={() => ctl.resetTransform()}>
                <ResetIcon />
              </ToolBtn>
              {/* A lone document has no caption to carry them, and nothing else they could be about. */}
              {documents.length === 1 && (
                <DocumentActions
                  name={docName(documents[0], 0)}
                  onRotate={() => rotate(documents[0])}
                  onDownload={() => download(documents[0])}
                />
              )}
              <span aria-hidden className="mx-1 h-4 w-px bg-border" />
              <ToolBtn
                label={fullscreen ? t("exitFullscreen") : t("fullscreen")}
                title={fullscreen ? t("exitFullscreenKey") : t("fullscreenKey")}
                onClick={() => setFullscreen((v) => !v)}
                wide={!fullscreen}
              >
                {fullscreen ? (
                  <CloseIcon />
                ) : (
                  <>
                    <ExpandIcon />
                    <span className="hidden text-xs font-medium sm:inline">{t("fullscreen")}</span>
                  </>
                )}
              </ToolBtn>
            </div>
          )}

          {navigation && <JumpOnRequest request={navigation.jumpTo} onJump={(i) => jump(ctl, i)} />}
          {documents.length > 1 && !navigation && !phone && (
            <JumpBar
              items={documents.map((d, i) => ({ key: d.src, name: docName(d, i) }))}
              onJump={(i) => jump(ctl, i)}
              register={registerBar}
            />
          )}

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
                className={cn(
                  "flex w-full flex-col items-center gap-10",
                  documents.length > 1 &&
                    (phone ? (bar?.slot ? "pb-4 pt-2" : "pb-4 pt-10") : "pb-14 pt-10"),
                )}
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
                      position={
                        documents.length > 1
                          ? {
                              index: i,
                              total: documents.length,
                              name: docName(d, i),
                            }
                          : undefined
                      }
                      actions={
                        phone ? undefined : (
                          <DocumentActions
                            name={docName(d, i)}
                            onRotate={() => rotate(d)}
                            onDownload={() => download(d)}
                          />
                        )
                      }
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
      <div
        ref={containerRef}
        onPointerDown={startDrag}
        className={cn("fixed inset-0 z-100 touch-none overflow-hidden bg-black/90", cursor)}
      >
        {content}
      </div>,
      document.body,
    );
  }

  return (
    <div
      ref={containerRef}
      onPointerEnter={() => (hovered.current = true)}
      onPointerLeave={() => (hovered.current = false)}
      onPointerDown={startDrag}
      className={cn("relative touch-none overflow-hidden bg-surface", cursor, className)}
    >
      {content}
    </div>
  );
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
  position?: { index: number; total: number; name: string };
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
      {position && (
        // Lines either side only between documents. Over the first there is nothing to divide, and its line ran just
        // under the section band's rule beside the panel, two rules a few pixels apart.
        <div className="mb-3 flex w-full items-center gap-3">
          <span aria-hidden className={cn("h-px flex-1", position.index > 0 && "bg-border")} />
          <div className="flex min-w-0 max-w-[85%] items-center gap-2 rounded-control border border-border bg-background py-0.5 pl-3 pr-0.5 text-xs font-medium text-foreground shadow-sm">
            <span className="shrink-0 tabular-nums text-muted">
              {position.index + 1}/{position.total}
            </span>
            <span className="truncate">{position.name}</span>
            {actions && (
              <>
                <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
                <span className="flex shrink-0 items-center gap-0.5">{actions}</span>
              </>
            )}
          </div>
          <span aria-hidden className={cn("h-px flex-1", position.index > 0 && "bg-border")} />
        </div>
      )}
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
          loading={<PdfLoading />}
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
    <div className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-control border border-border bg-background/90 p-1 shadow-sm backdrop-blur">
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
          className="h-7 max-w-64 min-w-0 cursor-pointer appearance-none truncate rounded-control bg-transparent pl-2 pr-7 text-xs font-medium text-foreground transition-colors hover:bg-hover"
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
        "flex size-9 items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-foreground",
        !bar?.slot && "border border-border bg-background/90 shadow-sm backdrop-blur",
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
}: {
  name: string;
  onRotate: () => void;
  onDownload: () => void;
}) {
  const t = useTranslations("receipt");
  return (
    <>
      <ToolBtn label={t("rotateDoc", { name })} onClick={onRotate}>
        <RotateIcon />
      </ToolBtn>
      <ToolBtn label={t("downloadDoc", { name })} onClick={onDownload}>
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
  wide,
}: {
  children: React.ReactNode;
  label: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  wide?: boolean;
}) {
  return (
    <PlainButton
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={title ?? label}
      className={cn(
        "flex h-[26px] items-center justify-center rounded-control text-muted transition-colors hover:bg-hover hover:text-foreground disabled:opacity-30",
        wide ? "gap-1.5 px-2 text-foreground" : "w-[26px]",
      )}
    >
      {children}
    </PlainButton>
  );
}

function PdfLoading() {
  const t = useTranslations("receipt");
  return (
    <div role="status" className="flex items-center gap-2.5 p-6 text-sm text-muted">
      <Spinner size="md" />
      {t("loadingPdf")}
    </div>
  );
}

function LoadFailed({ onRetry, pdfHref }: { onRetry: () => void; pdfHref?: string }) {
  const t = useTranslations("receipt");
  return (
    <div className="flex max-w-xs flex-col items-center gap-2 p-6 text-center">
      <p className="text-sm font-medium text-foreground">{t("loadFailed")}</p>
      <p className="text-xs text-muted">{t("loadFailedHint")}</p>
      <div className="mt-1 flex items-center gap-3">
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          {t("retry")}
        </Button>
        {pdfHref && (
          <a href={pdfHref} target="_blank" rel="noreferrer" className="text-xs text-accent">
            {t("pdfFailed")}
          </a>
        )}
      </div>
    </div>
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
