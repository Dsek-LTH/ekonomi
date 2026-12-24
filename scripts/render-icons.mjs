/**
 * Draws the app's icons: the coin from the login page (src/app/login/logo-coin.tsx) in its dark colours.
 * Run `node scripts/render-icons.mjs` after changing it. It writes every icon file.
 *
 * Two drawings of one coin. The large icons carry all of it, lettering included. The tab icon drops the lettering, which
 * is unreadable at 32px, and gives the room to the mark. At 16px and 32px in favicon.ico the woven border goes too.
 */
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const PINK = "#f280a1";
const PURPLE = "#a98bd8";
const FACE = "#1c1c1e";
// The manifest's background_color, behind the icons that have to fill their square.
const TILE = "#17171a";

const symbol = await readFile("public/symbol_rosa.svg", "utf8");
const MARK = symbol.match(/<path[^>]* d="([^"]+)"/)[1];

/** The guild's D centred on the coin. Its own box is 3.11 to 20.9 across and 0 to 24 down. */
function mark(height) {
  const s = height / 24;
  return `<path fill="${PINK}" fill-rule="evenodd" transform="scale(${s.toFixed(3)}) translate(-12.005 -12)" d="${MARK}"/>`;
}

function weave(radius, depth, lobes, copies, width) {
  const steps = lobes * 16;
  const points = Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * 2 * Math.PI;
    const r = radius + depth * Math.cos(lobes * a);
    return `${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`;
  });
  const uses = Array.from(
    { length: copies - 1 },
    (_, n) =>
      `<use href="#w" transform="rotate(${(((n + 1) * 360) / lobes / copies).toFixed(2)})"/>`,
  );
  return `<g fill="none" stroke="url(#ink)" stroke-width="${width}"><path id="w" d="M${points.join("L")}Z"/>${uses.join("")}</g>`;
}

// Helvetica Bold advance widths. The letters are placed one by one, since sharp cannot set text along a path.
const WIDTHS = {
  D: 722,
  "-": 333,
  S: 667,
  E: 667,
  K: 722,
  T: 611,
  I: 278,
  O: 778,
  N: 722,
  " ": 278,
  M: 833,
};

function legend(text, radius, size, spacing) {
  const widths = [...text].map((c) => (WIDTHS[c] / 1000) * size + spacing);
  let at = -widths.reduce((a, b) => a + b, 0) / 2;
  const letters = [...text].map((c, i) => {
    const angle = ((at + widths[i] / 2) / radius) * (180 / Math.PI);
    at += widths[i];
    // The ink's gradient would turn with each letter, so the lettering is plain pink.
    return `<text transform="rotate(${angle.toFixed(2)})" y="${-radius}">${c}</text>`;
  });
  return `<g fill="${PINK}" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="${size}" text-anchor="middle">${letters.join("")}</g>`;
}

const INK = `<defs><linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="-45" y1="-45" x2="45" y2="45"><stop stop-color="${PINK}"/><stop offset="1" stop-color="${PURPLE}"/></linearGradient></defs>`;
const disc = (stroke) =>
  `<circle r="${60 - stroke / 2}" fill="${FACE}" stroke="url(#ink)" stroke-width="${stroke}"/>`;

const FULL =
  INK +
  disc(2) +
  weave(50, 6.5, 18, 6, 0.6) +
  `<circle r="42.5" fill="none" stroke="url(#ink)" stroke-width="0.6"/>` +
  legend("D-SEKTIONEN EKONOMI", 34.5, 6, 1) +
  mark(44);
const TAB = INK + disc(5) + weave(50.5, 4, 18, 4, 1) + mark(66);
const TINY = INK + disc(8) + mark(76);

/** `box` is the side of the square the coin (120 wide) sits in, so a larger box leaves a margin. */
const svg = (art, box = 120, tile = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-box / 2} ${-box / 2} ${box} ${box}">${tile && `<rect x="${-box / 2}" y="${-box / 2}" width="${box}" height="${box}" fill="${tile}"/>`}${art}</svg>`;

const png = (source, size) =>
  sharp(Buffer.from(source), { density: (72 * size * 2) / 120 })
    .resize(size, size)
    .png()
    .toBuffer();

/** An .ico holding PNGs: a 6 byte header, a 16 byte entry for each, then the images. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size, e);
    head.writeUInt8(size, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((image) => image.data)]);
}

await writeFile(
  "src/app/icon.svg",
  svg(TAB).replace("><defs>", "><!-- Written by scripts/render-icons.mjs --><defs>") + "\n",
);
await writeFile(
  "src/app/favicon.ico",
  ico([
    { size: 16, data: await png(svg(TINY), 16) },
    { size: 32, data: await png(svg(TINY), 32) },
    { size: 48, data: await png(svg(TAB), 48) },
  ]),
);
// iOS fills transparency with black and rounds the corners itself.
await writeFile("src/app/apple-icon.png", await png(svg(FULL, 136, TILE), 180));
await writeFile("public/icons/icon-192.png", await png(svg(FULL), 192));
await writeFile("public/icons/icon-512.png", await png(svg(FULL), 512));
// Android keeps only the middle 80%.
await writeFile("public/icons/maskable-512.png", await png(svg(FULL, 156, TILE), 512));
