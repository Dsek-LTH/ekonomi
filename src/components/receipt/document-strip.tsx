"use client";

// The order is the order the viewer stacks them and the order they are stapled behind
// the cover for Fortnox.
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { IconReceipt } from "@/components/ui/icons";
import { useScrollStrip } from "@/lib/ui/scroll-strip";
import { cn } from "@/lib/ui/utils";
import { PlainButton, SOFT_FILL } from "@/components/ui/button";

export interface StripItem {
  key: string;
  src: string;
  mimeType: string;
  filename?: string;
}

const SLOP = 5;

interface Drag {
  key: string;
  startX: number;
  startIndex: number;
  index: number;
  keys: string[];
  step: number;
  before: string[];
  moving: boolean;
}

export function DocumentStrip({
  items,
  current,
  onSelect,
  onReorder,
  disabled,
}: {
  items: StripItem[];
  current: number;
  onSelect: (i: number) => void;
  onReorder: (keys: string[]) => void;
  disabled: boolean;
}) {
  const t = useTranslations("receipt");
  const bar = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLUListElement>(null);
  useScrollStrip(bar, current, row);
  const drag = useRef<Drag | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [draggedBy, setDraggedBy] = useState(0);
  const [moving, setMoving] = useState(false);
  const handlers = useRef({ onReorder, onSelect });
  useEffect(() => {
    handlers.current = { onReorder, onSelect };
  });

  function press(e: React.PointerEvent, key: string, index: number) {
    if (e.button !== 0) return;
    const tile = e.currentTarget as HTMLElement;
    const keys = items.map((i) => i.key);
    drag.current = {
      key,
      startX: e.clientX,
      startIndex: index,
      index,
      keys,
      step: tile.getBoundingClientRect().width + 8,
      before: keys,
      moving: false,
    };
    setDraggingKey(key);
    setDraggedBy(0);
  }

  useEffect(() => {
    if (!draggingKey) return;
    const end = () => {
      drag.current = null;
      setDraggingKey(null);
      setDraggedBy(0);
      setMoving(false);
    };
    const up = () => {
      const d = drag.current;
      if (d && !d.moving) handlers.current.onSelect(d.startIndex);
      end();
    };
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const delta = e.clientX - d.startX;
      if (!d.moving) {
        if (Math.abs(delta) < SLOP || disabled) return;
        d.moving = true;
        setMoving(true);
      }
      const last = d.keys.length - 1;
      const wanted = Math.min(Math.max(d.startIndex + Math.round(delta / d.step), 0), last);
      if (wanted !== d.index) {
        const next = d.keys.slice();
        next.splice(wanted, 0, ...next.splice(d.index, 1));
        d.keys = next;
        d.index = wanted;
        handlers.current.onReorder(next);
      }
      const offset = delta - (d.index - d.startIndex) * d.step;
      setDraggedBy(Math.min(Math.max(offset, -d.index * d.step), (last - d.index) * d.step));
    };
    const cancel = () => {
      const d = drag.current;
      if (d?.moving) handlers.current.onReorder(d.before);
      end();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [draggingKey, disabled]);

  return (
    // Scrolls where they do not all fit, with the one shown kept in view.
    <div ref={bar} className="scroll-strip relative -my-1 min-w-0 flex-1 overflow-x-auto py-1">
      <ul ref={row} className="relative flex w-max items-center gap-2" aria-label={t("documents")}>
        {items.map((item, i) => {
          const held = draggingKey === item.key;
          const name = item.filename ?? "";
          return (
            <li
              key={item.key}
              style={held && moving ? { transform: `translateX(${draggedBy}px)` } : undefined}
              className={cn("relative shrink-0", held && moving && "z-10")}
            >
              <PlainButton
                onPointerDown={(e) => press(e, item.key, i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(i);
                  }
                  const to = e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowRight" ? i + 1 : -1;
                  if (e.altKey && !disabled && to >= 0 && to < items.length) {
                    e.preventDefault();
                    const keys = items.map((x) => x.key);
                    keys.splice(to, 0, ...keys.splice(i, 1));
                    onReorder(keys);
                  }
                }}
                aria-current={i === current ? "true" : undefined}
                aria-label={t("showDocument", { n: i + 1, name })}
                title={`${name}\n${t("documentTileHint")}`}
                className={cn(
                  // All as wide, which the drag counts its steps by.
                  "flex h-9 w-28 touch-none select-none items-center gap-2 rounded-control px-1.5 text-left text-xs transition-colors md:w-40",
                  i === current
                    ? cn(SOFT_FILL, "font-medium")
                    : "text-muted hover:bg-hover hover:text-foreground",
                  // Solid while it is dragged over the others. The cursor is important, since globals.css gives every
                  // button the pointing hand.
                  held && moving && "cursor-grabbing! bg-background! shadow-[var(--shadow-card)]",
                )}
              >
                <Thumb item={item} />
                <span className="min-w-0 truncate">
                  <span className="tabular-nums">{i + 1}.</span> {name}
                </span>
              </PlainButton>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The photo itself, small, or a receipt for what cannot be drawn that way. */
function Thumb({ item }: { item: StripItem }) {
  const [failed, setFailed] = useState(false);
  const image = item.mimeType.startsWith("image/") && !/hei[cf]/.test(item.mimeType);
  return (
    <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-mark">
      {image && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL or an authenticated archive route, neither of which next/image can optimise
        <img
          src={item.src}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <IconReceipt className="size-4" />
      )}
    </span>
  );
}
