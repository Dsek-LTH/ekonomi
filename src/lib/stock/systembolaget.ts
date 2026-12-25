// Systembolaget's article number, parsed from what is pasted (usually a product page URL such as
// .../produkt/ol/norrlands-guld-141215/).
// Also reads their product page, so a new product can start from what Systembolaget says about it.
import { sekToOre } from "@/lib/domain/money";
import type { DrinkCategory, StockKind } from "@/lib/domain/types";

/** Systembolaget's are 4-7 digits today; loose because the format is theirs to change. */
const ARTICLE_NUMBER = /^\d{3,10}$/;

/** The article number in a bare number, URL or slug, or null. Taken from the end, since slugs carry digits of their own. */
export function parseSystembolagetId(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (ARTICLE_NUMBER.test(trimmed)) return trimmed;

  // Drop query and fragment first, they may carry unrelated numbers.
  const path = trimmed.split(/[?#]/)[0]!.replace(/\/+$/, "");
  const runs = path.match(/\d+/g);
  const last = runs?.[runs.length - 1];
  return last && ARTICLE_NUMBER.test(last) ? last : null;
}

/** Linked through their search, since `/produkt/{id}` is not a route the site serves. */
export function systembolagetSearchUrl(id: string): string | null {
  return ARTICLE_NUMBER.test(id)
    ? `https://www.systembolaget.se/sok?textQuery=${encodeURIComponent(id)}`
    : null;
}

/** What a new product can start from, read off Systembolaget's product page. Every field is checked by a person before saving. */
export interface SystembolagetProduct {
  systembolagetId: string;
  name: string;
  /** Per cent, 5.3 for 5.3 %. */
  abv: number | null;
  /** What one can or bottle holds. */
  volumeMl: number | null;
  /** Their shelf price with pant. */
  costPriceOre: number | null;
  /** The pant in that price, where their page states it (`recycleFee`). Null for a person to fill in. */
  depositOre: number | null;
  /** Null where their category is not one we file (alkoholfritt, say), for a person to pick. */
  category: DrinkCategory | null;
  /** Their own category line ("Öl, Ljus lager"), shown where `category` is null. */
  categoryText: string;
  /** What it comes in, as they write it: "Burk", "Flaska", "Bag-in-box". Empty where not stated. */
  packaging: string;
  /** Spirits are poured from an open bottle and counted by level; everything else by the unit. */
  kind: StockKind;
}

// Their "Cider & blanddrycker" is two drink types, told apart one level down: a cider is a
// fermented drink, a blanddryck is spirit-based (Briska is "Cider", Halmstad Crush "Blanddryck").
const BY_SUBCATEGORY: Record<string, DrinkCategory> = {
  cider: "OVRIG_JASTDRYCK",
  blanddryck: "SPRITDRYCK",
};

const BY_CATEGORY: Record<string, DrinkCategory> = {
  BEER: "OL",
  WINE: "VIN",
  SPIRITS: "SPRITDRYCK",
};

const NEXT_DATA = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;

/** The product object in the page's data: the one carrying this article number. Found by shape, not path, since the path is theirs. */
function findProduct(node: unknown, id: string): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const v of node) {
      const hit = findProduct(v, id);
      if (hit) return hit;
    }
    return null;
  }
  if (node === null || typeof node !== "object") return null;
  const o = node as Record<string, unknown>;
  if (o.productNumber === id && "alcoholPercentage" in o) return o;
  for (const v of Object.values(o)) {
    const hit = findProduct(v, id);
    if (hit) return hit;
  }
  return null;
}

const finite = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Reads a product page's HTML. Null when it holds no product with this number (a 404 page, or their site changed shape). */
export function readSystembolagetPage(html: string, id: string): SystembolagetProduct | null {
  const raw = NEXT_DATA.exec(html)?.[1];
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const p = findProduct(data, id);
  if (!p) return null;

  const name = [text(p.productNameBold), text(p.productNameThin)].filter(Boolean).join(" ");
  if (!name) return null;
  const level1 = text(p.categoryLevel1Id);
  const category =
    BY_CATEGORY[level1] ?? BY_SUBCATEGORY[text(p.categoryLevel2).toLowerCase()] ?? null;
  // Only spirits are counted by level, an open bottle poured from. Wine is counted by the bottle,
  // and a spirit-based blanddryck comes in cans, so both are counted by the unit like beer.
  const poured = level1 === "SPIRITS";
  const volume = finite(p.volume);
  const price = finite(p.priceInclVat);
  const deposit = finite(p.recycleFee);
  return {
    systembolagetId: id,
    name,
    abv: finite(p.alcoholPercentage),
    volumeMl: volume && volume > 0 ? Math.round(volume) : null,
    costPriceOre: price != null && price >= 0 ? sekToOre(price) : null,
    depositOre: deposit != null && deposit >= 0 ? sekToOre(deposit) : null,
    category,
    categoryText: text(p.customCategoryTitle),
    packaging: text(p.bottleText),
    kind: poured ? "VOLUME" : "UNIT",
  };
}

/** The page fetched for an article number. The slug before it is ignored by their site, so any will do. */
export function systembolagetProductUrl(id: string): string | null {
  return ARTICLE_NUMBER.test(id) ? `https://www.systembolaget.se/produkt/dryck/${id}/` : null;
}

/** Millilitres as the shelf's names write them: 330 is "33", 355 is "35,5". */
const clOf = (ml: number): string =>
  (ml / 10).toLocaleString("sv-SE", { maximumFractionDigits: 1 });

/**
 * The name a fetched product starts with: theirs, the size and what it comes in, "Norrlands Guld
 * Export 33 cl burk". The packaging is there because the same beer is often kept as a can and as
 * a glass bottle, and two products may not share a name. A spirit is left at its size, since a
 * bottle is all it comes in.
 */
export function systembolagetName(
  sb: Pick<SystembolagetProduct, "name" | "volumeMl" | "packaging" | "kind">,
): string {
  const pack = sb.packaging.toLowerCase();
  const plainBottle = sb.kind === "VOLUME" && pack === "flaska";
  return [sb.name, sb.volumeMl ? `${clOf(sb.volumeMl)} cl` : "", plainBottle ? "" : pack]
    .filter(Boolean)
    .join(" ");
}
