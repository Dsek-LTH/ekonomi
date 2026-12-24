"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { PlainButton } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { ring } from "./banknote-pattern";

/** The woven border: one waving ring drawn this many times, turned a little each time, as in the note's rosette. */
const WEAVE = { d: ring(50, 6.5, 18), lobes: 18, copies: 6 };

/** One side of the coin, printed like the note behind it: a woven border in the two inks, then a line of microprint. */
function Face({ id, legend, children }: { id: string; legend: string; children: React.ReactNode }) {
  return (
    <svg viewBox="-60 -60 120 120" fill="none" className="size-full">
      <defs>
        <linearGradient
          id={`${id}-ink`}
          gradientUnits="userSpaceOnUse"
          x1="-45"
          y1="-45"
          x2="45"
          y2="45"
        >
          <stop offset="0" stopColor="var(--color-action-from)" />
          <stop offset="1" stopColor="var(--color-purple)" />
        </linearGradient>
        {/* Engraving: slanted lines of ink, at the angle the note's own value is cut. */}
        <pattern
          id={`${id}-engraved`}
          width="4"
          height="1.9"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-14)"
        >
          <rect width="4" height="1.15" fill="var(--color-action-from)" />
        </pattern>
        {/* Clockwise from the bottom, so the lettering is centred over the top. */}
        <path id={`${id}-legend`} d="M0 34.5A34.5 34.5 0 1 1 0.01 34.5" />
      </defs>
      <circle r="59" className="fill-background" stroke={`url(#${id}-ink)`} strokeWidth="2" />
      <g stroke={`url(#${id}-ink)`} strokeWidth="0.5">
        {Array.from({ length: WEAVE.copies }, (_, n) => (
          <path
            key={n}
            d={WEAVE.d}
            transform={`rotate(${((n * 360) / WEAVE.lobes / WEAVE.copies).toFixed(3)})`}
          />
        ))}
        <circle r="42.5" />
      </g>
      <text
        fill={`url(#${id}-ink)`}
        fontSize="6"
        fontWeight="600"
        letterSpacing="1"
        textAnchor="middle"
        className="uppercase"
      >
        <textPath href={`#${id}-legend`} startOffset="50%">
          {legend}
        </textPath>
      </text>
      {children}
    </svg>
  );
}

const TOSS_MS = 750;
const HALF_TURNS = 5;

/**
 * How wide one face looks through a toss: its full width head on, nothing edge on or turned away. Squeezing flat pictures
 * gives the look of a spin without any 3D, so the browser has next to nothing to draw. `from` is the face's angle at the start.
 */
function spin(from: number): Keyframe[] {
  const steps = HALF_TURNS * 8;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + (i / steps) * HALF_TURNS * Math.PI;
    return { transform: `scaleX(${Math.max(0, Math.cos(angle))})`, visibility: "visible" };
  });
}

/** The guild's symbol as a coin. A click tosses it, and it lands on its other side. */
export function LogoCoin() {
  const t = useTranslations("login");
  const coin = useRef<HTMLSpanElement>(null);
  const front = useRef<HTMLSpanElement>(null);
  const back = useRef<HTMLSpanElement>(null);
  const [showsBack, setShowsBack] = useState(false);

  function toss() {
    // A coin in the air has to land before it can be tossed again.
    if (coin.current?.getAnimations().length) return;
    setShowsBack(!showsBack);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    coin.current?.animate(
      [
        { transform: "translateY(0)", easing: "ease-out" },
        { transform: "translateY(-72px)", easing: "ease-in" },
        { transform: "translateY(0)" },
      ],
      TOSS_MS,
    );
    front.current?.animate(spin(showsBack ? Math.PI : 0), TOSS_MS);
    back.current?.animate(spin(showsBack ? 0 : Math.PI), TOSS_MS);
  }

  return (
    <PlainButton
      onClick={toss}
      aria-label={t("flipCoin")}
      title={t("flipCoin")}
      className="mx-auto mb-6 block rounded-full"
    >
      <span ref={coin} className="relative block size-32">
        <span ref={front} className={cn("absolute inset-0", showsBack && "invisible")}>
          <Face id="login-coin-front" legend={t("coin.front")}>
            <image href="/symbol_rosa.svg" x="-16.5" y="-21" width="33" height="44" />
          </Face>
        </span>
        <span ref={back} className={cn("absolute inset-0", !showsBack && "invisible")}>
          <Face id="login-coin-back" legend={t("coin.back")}>
            <g textAnchor="middle" fontWeight="800">
              <text
                y="13"
                fontSize="46"
                fill="url(#login-coin-back-engraved)"
                stroke="var(--color-action-from)"
                strokeWidth="0.8"
              >
                1
              </text>
              <text
                y="24"
                fontSize="7.5"
                letterSpacing="1.5"
                fill="url(#login-coin-back-ink)"
                className="uppercase"
              >
                {t("coin.unit")}
              </text>
            </g>
          </Face>
        </span>
      </span>
    </PlainButton>
  );
}
