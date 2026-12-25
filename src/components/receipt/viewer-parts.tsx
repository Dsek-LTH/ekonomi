"use client";

// What both of the viewer's ways of showing documents use: the marks over a page, a document's caption in a stack, and
// the states of a PDF that is loading or failed. The PDF stack (pdf-stack.tsx) and the stack of anything else
// (receipt-viewer-impl.tsx) each lay these out in their own way.
import { IconSync } from "@/components/ui/icons";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/ui/utils";

/** Text to be selected, not dragged: a PDF's own, and a document's name on its caption. */
export const TEXT_SELECTOR = ".textLayer span, .document-name";
/** The same for react-zoom-pan-pinch, which puts the first dot there itself. */
export const TEXT_EXCLUDE = ["textLayer span", "document-name"];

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
export const RevealContext = createContext<((el: Element) => void) | null>(null);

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
export function Marks({
  marks,
  page,
  turn = 0,
}: {
  marks?: ViewerMark[];
  page: number;
  turn?: number;
}) {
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

/**
 * A PDF on its way: a blank page as wide as the page will be, at A4's proportions, so the documents below do not move
 * up into its place and back down again when it arrives (and the jump bar does not count them as in view).
 */
export function PdfLoading({ width }: { width: number }) {
  const t = useTranslations("receipt");
  return (
    <div
      role="status"
      style={{ width, height: Math.round(width * Math.SQRT2) }}
      className="flex items-center justify-center gap-2.5 rounded-mark bg-white text-sm text-muted shadow-[var(--shadow-card)]"
    >
      <Spinner size="md" />
      {t("loadingPdf")}
    </div>
  );
}

export function LoadFailed({ onRetry, pdfHref }: { onRetry: () => void; pdfHref?: string }) {
  const t = useTranslations("receipt");
  return (
    <div className="flex max-w-xs flex-col items-center gap-2 p-6 text-center">
      <p className="text-sm font-medium text-foreground">{t("loadFailed")}</p>
      <p className="text-xs text-muted">{t("loadFailedHint")}</p>
      <div className="mt-1 flex items-center gap-3">
        <Button phoneIcon={t("retry")} variant="secondary" onClick={onRetry}>
          <IconSync className="size-4" />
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

/** Where a document sits in a stack of several: its number and name, and its own buttons. */
export interface SheetPosition {
  index: number;
  total: number;
  name: string;
}

/**
 * A document's caption in a stack of several: over its top right corner, plain text and its buttons on the panel's
 * ground. A floating card over each document was one card too many, and the gap between documents divides them
 * without a line.
 */
export function Caption({
  position,
  actions,
  className,
  style,
}: {
  position: SheetPosition;
  actions?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div className={cn("mb-1.5 flex w-full items-center justify-end", className)} style={style}>
      <div className="flex h-7 min-w-0 max-w-[85%] items-center gap-1.5 text-xs font-medium text-muted">
        <span className="shrink-0 tabular-nums text-faint">
          {position.index + 1}/{position.total}
        </span>
        <span className="document-name cursor-text select-text truncate">{position.name}</span>
        {actions && <span className="-mr-1 flex shrink-0 items-center">{actions}</span>}
      </div>
    </div>
  );
}

const RESIZE_SETTLE_MS = 180;

/** How long a jump to a document scrolls. */
export const JUMP_MS = 300;

/** Until when a scroll that a jump starts is not taken as the reader moving to another document. */
export const quietUntil = () => Date.now() + JUMP_MS + 100;

/**
 * The settled width of the box `ref` is on, not its live width: a PDF page is re-rasterised at every value this takes,
 * so dragging the panel's edge, or resizing the window, meant a full pdf.js render per frame, and the drag crawled.
 * `dep` changes when the ref moves to another element.
 */
export function useSettledWidth(ref: React.RefObject<HTMLElement | null>, dep?: unknown): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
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
  }, [ref, dep]);
  return width;
}

/**
 * How wide a page opens in a viewer `width` wide. On a wide screen a margin either side frames the page. A phone gives
 * it nearly all the width there is.
 */
export function layoutFor(width: number, phone: boolean): { inset: number; pageWidth: number } {
  const inset = phone ? 24 : Math.max(48, Math.round(width * 0.06));
  return { inset, pageWidth: width ? Math.min(width - inset, 1100) : 600 };
}

/**
 * The surface of everything that floats over the documents: the jump bar and the tools on a phone. No edge line, a
 * hairline ring and a soft lift instead, so it reads as one piece over the page rather than a box drawn on it.
 */
export const FLOAT =
  "bg-background/95 shadow-[0_1px_2px_rgb(0_0_0/0.06),0_6px_20px_rgb(0_0_0/0.08)] ring-1 ring-black/[0.06] backdrop-blur-md dark:ring-white/10";
