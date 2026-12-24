import { cn } from "@/lib/ui/utils";

const PINK = "var(--color-action-from)";
const PURPLE = "var(--color-purple)";

/** A closed ring that waves in and out `lobes` times. Rounded, so the server and the browser write the same path. */
export function ring(radius: number, depth: number, lobes: number): string {
  const steps = lobes * 24;
  const points = Array.from({ length: steps }, (_, i) => {
    const angle = (i / steps) * 2 * Math.PI;
    const r = radius + depth * Math.cos(lobes * angle);
    return `${(r * Math.cos(angle)).toFixed(1)} ${(r * Math.sin(angle)).toFixed(1)}`;
  });
  return `M${points.join("L")}Z`;
}

/** The rings of the rosette from the outside in. Each is drawn `copies` times, turned a little each time, which weaves the lines. */
const RINGS = [
  { id: "edge", copies: 6, lobes: 36, d: ring(186, 9, 36) },
  { id: "outer", copies: 12, lobes: 12, d: ring(146, 32, 12) },
  { id: "middle", copies: 14, lobes: 7, d: ring(92, 34, 7) },
  { id: "inner", copies: 12, lobes: 5, d: ring(40, 20, 5) },
];

/**
 * The rosette in two pictures, every other ring in each, turning against each other. The pictures turn, not the rings
 * inside them: a ring moved inside its svg is drawn again on every frame, a whole svg is drawn once and only moved.
 */
function Rosette({ className }: { className: string }) {
  return (
    <div className={cn("absolute", className)}>
      {[0, 1].map((half) => (
        <svg
          key={half}
          viewBox="-200 -200 400 400"
          fill="none"
          className="absolute inset-0 size-full will-change-transform"
          style={{
            animation: `login-rosette-turn ${half ? 200 : 260}s linear infinite ${half ? "reverse" : "normal"}`,
          }}
        >
          <defs>
            <linearGradient
              id={`login-rosette-ink-${half}`}
              gradientUnits="userSpaceOnUse"
              x1="-180"
              y1="-180"
              x2="180"
              y2="180"
            >
              <stop offset="0.15" stopColor={PURPLE} />
              <stop offset="0.85" stopColor={PINK} />
            </linearGradient>
          </defs>
          {RINGS.filter((_, i) => i % 2 === half).map((r) => (
            <g key={r.id} stroke={`url(#login-rosette-ink-${half})`} strokeWidth="0.4">
              <path id={`login-ring-${r.id}`} d={r.d} />
              {Array.from({ length: r.copies - 1 }, (_, n) => (
                <use
                  key={n}
                  href={`#login-ring-${r.id}`}
                  transform={`rotate(${(((n + 1) * 360) / r.lobes / r.copies).toFixed(3)})`}
                />
              ))}
            </g>
          ))}
        </svg>
      ))}
    </div>
  );
}

const LINES = 44;

/** The width the tint repeats at. Every wave in it fits a whole number of times, so one tile runs on into the next. */
const TILE = 1600;

/** One line of the tint that covers the note. The lines bunch up and spread out, which reads as folds in the paper. */
function tintLine(line: number): string {
  const points = Array.from({ length: 65 }, (_, i) => {
    const x = (i * TILE) / 64;
    const turn = (x / TILE) * 2 * Math.PI;
    const y =
      line * 22 -
      20 +
      46 * Math.sin(turn + line * 0.09) +
      26 * Math.sin(2 * turn - line * 0.17) * Math.cos(turn);
    return `${x} ${y.toFixed(1)}`;
  });
  return `M${points.join("L")}`;
}

const TINT = Array.from({ length: LINES }, (_, i) => tintLine(i));
const MICROPRINT_LINES = [9, 21, 33];

/** Engraving: a solid shape cut into fine slanted lines, the way the guild's own D is drawn. */
const ENGRAVED = "repeating-linear-gradient(-14deg, black 0 2px, transparent 2px 4.5px)";

/** The hologram's colours down the foil stripe. */
const FOIL =
  "linear-gradient(180deg, #f280a1, #a98bd8 18%, #7cc7e8 34%, #9fe0c0 50%, #f3d48a 66%, #f0a08c 82%, #f280a1)";
const FOIL_REVERSED = FOIL.replace("180deg", "0deg");

function Foil({ className }: { className: string }) {
  return (
    <div className={cn("absolute inset-y-0", className)}>
      <div
        className="absolute inset-0 border-x border-white/40 opacity-25"
        style={{ backgroundImage: FOIL }}
      />
      {/* The symbols run through the colours the other way, so they stand out from the stripe. */}
      <div
        className="absolute inset-y-0 left-1/2 w-[1.78rem] -translate-x-1/2 opacity-80"
        style={{
          // A column of symbols, with every other one cut out by the second mask to leave a gap. The layer is as
          // wide as the symbol, since WebKit paints whatever lies beside it.
          maskImage:
            "url(/symbol_rosa.svg), repeating-linear-gradient(black 0 2.4rem, transparent 2.4rem 4.8rem)",
          maskSize: "1.78rem 2.4rem, auto",
          maskRepeat: "repeat-y, repeat",
          maskPosition: "center top",
          maskComposite: "intersect",
          backgroundImage: FOIL_REVERSED,
        }}
      />
    </div>
  );
}

const SERIAL = "DSEK 0420 1337";

/**
 * The page as a modern banknote, printed behind the login: a fine line tint in two inks, a rosette, a foil stripe, a
 * security thread, the value, the serial number twice, and the guild's symbol engraved. Three of the tint's lines carry
 * microprint. Only the tint and the rosette move, as finished pictures. The narrow parts at the sides are left out on a phone, which only has room for the middle of the note.
 */
export function BanknotePattern({ microprint }: { microprint: string }) {
  const print = `${microprint} `.repeat(8);
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden select-none"
    >
      {/* The mask stays put while the lines move under it: clear in the middle, so no line runs through the login text. */}
      <div
        className="@container-size absolute inset-0 overflow-hidden opacity-40"
        style={{ maskImage: "radial-gradient(circle at center, transparent 13rem, black 34rem)" }}
      >
        {/* Two tiles side by side, each covering the page. Sliding by one tile ends where it began. */}
        <svg
          viewBox={`0 0 ${2 * TILE} 900`}
          fill="none"
          className="absolute top-1/2 left-0 max-w-none -translate-y-1/2 will-change-transform"
          style={{
            width: "max(200cqw, 355.6cqh)",
            animation: "login-tint-slide 150s linear infinite",
          }}
        >
          <defs>
            <linearGradient id="login-tint-ink" gradientUnits="userSpaceOnUse" x1="0" x2={TILE}>
              <stop offset="0" stopColor={PINK} />
              <stop offset="0.45" stopColor={PURPLE} />
              <stop offset="0.6" stopColor={PURPLE} />
              <stop offset="1" stopColor={PINK} />
            </linearGradient>
          </defs>
          <g id="login-tint">
            {TINT.map((d, i) => (
              <path
                key={i}
                id={`login-tint-${i}`}
                d={d}
                stroke="url(#login-tint-ink)"
                strokeWidth="0.7"
              />
            ))}
            {MICROPRINT_LINES.map((i) => (
              <text key={i} fill="url(#login-tint-ink)" fontSize="8" dy="-3">
                <textPath href={`#login-tint-${i}`}>{print}</textPath>
              </text>
            ))}
          </g>
          <use href="#login-tint" x={TILE} />
        </svg>
      </div>

      <Rosette className="-top-40 -right-40 size-[42rem] opacity-70 max-xl:size-[30rem] max-sm:-top-44 max-sm:-right-44 max-sm:size-[26rem]" />

      <Foil className="left-[5%] w-16 max-lg:hidden" />

      {/* The security thread: metal that dives in and out of the paper. */}
      <div
        className="absolute inset-y-0 right-[19%] w-1 opacity-50 max-lg:hidden"
        style={{
          backgroundImage: `linear-gradient(${PINK}, ${PURPLE}, ${PINK})`,
          maskImage: "repeating-linear-gradient(black 0 2.5rem, transparent 2.5rem 4rem)",
        }}
      />

      <div
        className="absolute bottom-[7%] left-[13%] h-88 w-65 opacity-45 max-lg:hidden"
        style={{ maskImage: ENGRAVED }}
      >
        <div
          className="size-full"
          style={{
            maskImage: "url(/symbol_rosa.svg)",
            maskSize: "contain",
            maskRepeat: "no-repeat",
            backgroundImage: `linear-gradient(160deg, ${PINK}, ${PURPLE})`,
          }}
        />
      </div>

      <div
        className="absolute right-[3%] bottom-0 bg-clip-text text-[15rem] leading-none font-bold tracking-tighter text-transparent opacity-60 max-lg:text-[8rem]"
        style={{
          backgroundImage: `linear-gradient(100deg, ${PURPLE}, ${PINK})`,
          maskImage: ENGRAVED,
        }}
      >
        100
      </div>

      <div className="absolute top-8 left-[13%] font-mono text-sm tracking-[0.25em] text-action-from opacity-80 max-lg:left-6">
        {SERIAL}
      </div>
      <div className="absolute right-4 bottom-54 font-mono text-xs tracking-[0.25em] text-purple opacity-80 [writing-mode:vertical-rl] max-lg:hidden">
        {SERIAL}
      </div>
    </div>
  );
}
