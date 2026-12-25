"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

// Measures before paint so the pill is in place on first frame. useLayoutEffect is a warned no-op on the server.
const useMeasureEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Where the active option is in the track's coordinates. `animate` is off for the first placement, so the pill does not slide in from the corner. */
export type Placement = { x: number; y: number; w: number; h: number; animate: boolean };

/**
 * The option drawn as chosen: the one clicked, at once, until the owner's value catches up. A tab kept in the URL takes
 * a moment to come back, and in that moment the pill sat still while the pressed label already looked chosen, so the
 * two met halfway. The pill leaves on the click instead.
 */
export function useChosen<T>(value: T) {
  const [chosen, setChosen] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setChosen(value);
  }
  return [chosen, setChosen] as const;
}

/**
 * The look of the chosen option, the same in all three tracks (CollectionSwitch, ViewToggle, FilterTabs). Round inside
 * a round track, so the curves run parallel at any height. The pink hue, not the primary button: what is shown is a
 * view, not the next step. The card's own colour is darker than the track in dark mode, and looked pressed in.
 */
export const PILL = "rounded-full bg-action-from/25";

/**
 * The pill that slides between a track's options (CollectionSwitch, ViewToggle). Give each option `collect(i)` as its
 * ref and draw the pill with `pillStyle`. `shape` names what can change an option's width (labels, counts), since the
 * options array is a fresh one every render.
 */
export function useSlidingPill(activeIndex: number, shape: string) {
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const [placement, setPlacement] = useState<Placement | null>(null);

  useMeasureEffect(() => {
    const el = itemRefs.current[activeIndex];
    if (!el) {
      setPlacement(null);
      return;
    }
    // Measured from the track's padding edge (minus clientLeft), with bounding rects: offsetLeft/offsetWidth round to whole pixels.
    const measure = () => {
      const track = el.parentElement;
      if (!track) return;
      const r = el.getBoundingClientRect();
      const t = track.getBoundingClientRect();
      setPlacement((prev) => ({
        x: r.left - t.left - track.clientLeft,
        y: r.top - t.top - track.clientTop,
        w: r.width,
        h: r.height,
        animate: prev !== null,
      }));
    };
    measure();
    // Widths change without a re-render (webfont landing, a count going 9 to 10 to the left), so the track is observed too.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [activeIndex, shape]);

  const collect = (i: number) => (el: HTMLElement | null) => {
    itemRefs.current[i] = el;
  };

  const pillStyle: React.CSSProperties | undefined = placement
    ? {
        transform: `translate3d(${placement.x}px, ${placement.y}px, 0)`,
        width: placement.w,
        height: placement.h,
      }
    : undefined;

  /** Classes for the pill: absolute over the track, hidden until measured, sliding once it has been. */
  const pillClass = [
    "pointer-events-none absolute left-0 top-0",
    placement ? "" : "opacity-0",
    // `transform` and `width` together: options differ in width. Reduced motion is handled by globals.css.
    placement?.animate ? "transition-[transform,width] duration-200 ease-out" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return { placement, collect, pillStyle, pillClass };
}
