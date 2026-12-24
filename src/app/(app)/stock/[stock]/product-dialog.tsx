"use client";

// The form a product is created and corrected in, opened from the list (new) and from the product page (existing).
import { Issue } from "@/components/ui/notice";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { TagChips } from "@/components/stock/tag-chips";
import { AmountInput } from "@/components/ui/amount-input";
import { Field, FieldAction, FieldGroup, Input, SuffixedInput } from "@/components/ui/field";
import { IconCheck, IconScan, IconSearch, IconX, IconPencil } from "@/components/ui/icons";
import { BarcodeScanner } from "@/components/stock/barcode-scanner";
import { Modal, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { useMutation } from "@/components/shell/use-mutation";
import type { StockProductDto } from "@/lib/data/stock";
import type { CreateStockProduct } from "@/lib/api/schemas/stock";
import {
  parseSystembolagetId,
  systembolagetName,
  type SystembolagetProduct,
} from "@/lib/stock/systembolaget";
import { isAlcoholFreeAbv } from "@/lib/stock/alcohol-free";
import { resolveApiError } from "@/lib/ui/api-error";
import { MAX_TAG, MAX_TAGS, cleanTags, hasTag } from "@/lib/stock/tags";
import { isInternalCode, validGtin } from "@/lib/stock/barcode";
import type { DrinkCategory, StockKind } from "@/lib/domain/types";
import { CATEGORIES } from "@/lib/domain/categories";
import { isSum, oreToSEK, sekToInput, sekToOre, settleAmount } from "@/lib/domain/money";
import { Checkbox } from "@/components/ui/checkbox";
import { useStock, type StockGroupChoice } from "@/components/stock/stock-context";
import { cn } from "@/lib/ui/utils";

const KIND_OPTIONS: StockKind[] = ["UNIT", "VOLUME"];

type Draft = {
  name: string;
  kind: StockKind;
  /** The product type its accounts come from. */
  groupId: string;
  /** The drink type. Only asked for in a stock that files the restaurangrapport. */
  category: DrinkCategory;
  abv: string;
  /** What one can or bottle holds. */
  volumeMl: string;
  /** The price without pant, as an invoice prints it. Saved with the pant added (StockProduct.costPriceOre). */
  costPrice: string;
  deposit: string;
  shelfLifeMonths: string;
  ean: string;
  /** Said to have no barcode, so it is given one of the section's own. */
  noBarcode: boolean;
  systembolagetId: string;
  tags: string[];
};

/** The group a drink type is pre-selected for, or the stock's first. */
const groupFor = (groups: StockGroupChoice[], category: DrinkCategory | null): string =>
  (groups.find((g) => g.category === category) ?? groups[0])?.id ?? "";

const emptyDraft = (groups: StockGroupChoice[]): Draft => ({
  name: "",
  kind: "UNIT",
  groupId: groupFor(groups, "OL"),
  category: "OL",
  abv: "",
  volumeMl: "",
  costPrice: "",
  deposit: "",
  shelfLifeMonths: "",
  ean: "",
  noBarcode: false,
  systembolagetId: "",
  tags: [],
});

const draftOf = (p: StockProductDto): Draft => ({
  name: p.name,
  kind: p.kind,
  groupId: p.groupId,
  category: p.category ?? "OL",
  abv: p.abv?.toString() ?? "",
  volumeMl: p.volumeMl?.toString() ?? "",
  // The stored price includes the pant, so the field shows it less the pant.
  costPrice: p.costPriceOre != null ? sekToInput(oreToSEK(p.costPriceOre - p.depositOre)) : "",
  deposit: p.depositOre > 0 ? sekToInput(oreToSEK(p.depositOre)) : "",
  shelfLifeMonths: p.shelfLifeMonths?.toString() ?? "",
  ean: p.ean ?? "",
  noBarcode: isInternalCode(p.ean),
  systembolagetId: p.systembolagetId ?? "",
  tags: p.tags,
});

/** Empty means "not stated", which is a different thing from zero. */
const num = (s: string): number | undefined => {
  const trimmed = s.trim();
  if (trimmed === "") return undefined;
  // A sum not yet worked out (Enter on a dialog's last field) is read as its answer.
  const settled = isSum(trimmed) ? settleAmount(trimmed) : trimmed;
  if (settled == null) return undefined;
  // Spaces out first: an amount field holds "1 000,00" (sekToInput).
  const n = Number(settled.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
};
const int = (s: string): number | undefined => {
  const n = num(s);
  return n == null ? undefined : Math.round(n);
};

/**
 * A product to start from, read off a receipt line (stock/[stock]/delivery). Prices in öre, the price without pant
 * as the receipt prints it. Its name is learnt as a receipt name, so the next receipt finds the product.
 */
export interface ProductSeed {
  name: string;
  abv?: number;
  volumeMl?: number;
  priceOre?: number;
  depositOre?: number;
  systembolagetId?: string;
  receiptName?: string;
}

/** A seed as the form's fields: only what it states, the rest as an empty form has it. */
const seeded = (seed: ProductSeed): Partial<Draft> => ({
  name: seed.name,
  ...(seed.abv != null && { abv: String(seed.abv).replace(".", ",") }),
  ...(seed.volumeMl != null && { volumeMl: String(seed.volumeMl) }),
  ...(seed.priceOre != null && { costPrice: sekToInput(oreToSEK(seed.priceOre)) }),
  ...(seed.depositOre && { deposit: sekToInput(oreToSEK(seed.depositOre)) }),
  ...(seed.systembolagetId && { systembolagetId: seed.systembolagetId }),
});

export function ProductDialog({
  product,
  name,
  ean,
  seed,
  knownTags = [],
  onClose,
  onCreated,
}: {
  product: StockProductDto | null;
  /** A name to start from, for a product being invented mid-sheet. */
  name?: string;
  /** A barcode to start from, for one invented by scanning an unknown code. */
  ean?: string;
  /** A receipt line to start from. With an article number, the product is fetched from Systembolaget at once. */
  seed?: ProductSeed;
  /** The tags other products already carry, offered in the picker. Handed in because every opening screen already holds the products. */
  knownTags?: string[];
  onClose: () => void;
  /** Told the id of a product this dialog has just made, for a caller that wants to carry on with it. */
  onCreated?: (id: string) => void;
}) {
  const t = useTranslations("stock");
  const { stock, traits, groups } = useStock();
  // What the restaurangrapport needs of a product: a drink type, a strength and a size. Not asked for elsewhere.
  const reported = traits.filesRestaurangrapport;
  const { pending, mutate } = useMutation();
  const [scanning, setScanning] = useState(false);
  const [d, setD] = useState<Draft>(
    product
      ? draftOf(product)
      : {
          ...emptyDraft(groups),
          name: name ?? "",
          ean: ean ?? "",
          ...(seed && seeded(seed)),
        },
  );
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));
  // Asked before a product is taken as having no barcode (see the box under the barcode field).
  const [askingNoBarcode, setAskingNoBarcode] = useState(false);
  // Answering the question removes the buttons, which would drop focus to the top of the dialog.
  // It goes back to the checkbox instead, so Tab carries on from there.
  const noBarcodeRef = useRef<HTMLDivElement>(null);
  function answerNoBarcode(none: boolean) {
    if (none) set("noBarcode", true);
    setAskingNoBarcode(false);
    noBarcodeRef.current?.querySelector("input")?.focus();
  }
  const ownCode = product && isInternalCode(product.ean) ? product.ean : null;

  // A new product in the bar's stock starts with a choice: read it off Systembolaget's page, or type it in.
  const tRoot = useTranslations();
  // A seed without an article number has nothing to fetch: straight to the form with what the receipt said.
  const [step, setStep] = useState<"source" | "form">(
    !product && reported && (!seed || seed.systembolagetId) ? "source" : "form",
  );
  const [link, setLink] = useState(seed?.systembolagetId ?? "");
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  // Their category, kept where it names no one drink type of ours, so the field can say what to pick from.
  const [sbCategory, setSbCategory] = useState<string | null>(null);
  const linkId = parseSystembolagetId(link);

  async function fetchFromSystembolaget() {
    if (!linkId || fetching) return;
    setFetching(true);
    setFetchError(null);
    try {
      const res = await fetch(
        `/api/stock/systembolaget?stock=${encodeURIComponent(stock)}&q=${encodeURIComponent(linkId)}`,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFetchError(resolveApiError(tRoot, data) ?? tRoot("common.error.action"));
        return;
      }
      const sb = data as SystembolagetProduct;
      // Alcohol-free is not stocked (lib/stock/alcohol-free.ts): said here, before anything is filled in.
      if (reported && isAlcoholFreeAbv(sb.abv)) {
        setFetchError(t("products.systembolaget.alcoholFree"));
        return;
      }
      setD((p) => {
        const category = sb.category ?? p.category;
        const volume = sb.volumeMl?.toString() ?? "";
        return {
          ...p,
          name: systembolagetName(sb),
          kind: sb.kind,
          category,
          groupId: groupFor(groups, category),
          abv: sb.abv?.toString().replace(".", ",") ?? "",
          volumeMl: volume,
          // Their shelf price includes the pant. Where they state the pant it is split off; where not, the
          // whole price stands and the pant field is left for a person.
          costPrice:
            sb.costPriceOre != null
              ? sekToInput(oreToSEK(sb.costPriceOre - (sb.depositOre ?? 0)))
              : "",
          deposit: sb.depositOre ? sekToInput(oreToSEK(sb.depositOre)) : "",
          systembolagetId: sb.systembolagetId,
          // What was paid, from the receipt it came off, over the shelf price.
          ...(seed?.priceOre != null && { costPrice: sekToInput(oreToSEK(seed.priceOre)) }),
          ...(seed?.depositOre && { deposit: sekToInput(oreToSEK(seed.depositOre)) }),
        };
      });
      setSbCategory(sb.category ? null : sb.categoryText || null);
      setStep("form");
    } catch {
      setFetchError(tRoot("common.error.network"));
    } finally {
      setFetching(false);
    }
  }

  // A receipt line with an article number is fetched as soon as the form opens: the person came for that product.
  const autoFetched = useRef(false);
  useEffect(() => {
    if (autoFetched.current || step !== "source" || !seed?.systembolagetId) return;
    autoFetched.current = true;
    void fetchFromSystembolaget();
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isVolume = traits.usesOpenLevels && d.kind === "VOLUME";

  /** The tags on offer: the rest of the shelf's, less what this product already carries (those are the chips above the picker). */
  const tagOptions = cleanTags(knownTags).filter((tag) => !hasTag(d.tags, tag));
  const tagsFull = d.tags.length >= MAX_TAGS;
  // The route refuses a longer tag, so the offer says so instead of doing nothing when pressed.
  const tooLong = (text: string) => text.trim().length > MAX_TAG;

  /** Picked from the list or typed; a tag the product already carries, however spelled, is not a second tag. */
  const addTag = (text: string) => {
    if (tagsFull || tooLong(text) || hasTag(d.tags, text)) return;
    set("tags", cleanTags([...d.tags, text]));
  };

  // The article number is optional, but something typed that is not one is a mistake worth stopping.
  const sbFault =
    d.systembolagetId.trim() !== "" && parseSystembolagetId(d.systembolagetId) === null;

  /**
   * What is still missing before this is a product. Required: a barcode (scanning registers stock), strength and size
   * (the restaurangrapport is litres and pure alcohol), a cost (the shelf's value), and for a spirit the bottle size
   * (its rungs are fractions of it). Mirrors the route's rule, so the button is never live for something the server rejects.
   */
  const blockerFault =
    d.name.trim() === ""
      ? "nameRequired"
      : !d.noBarcode && d.ean.trim() === ""
        ? "eanRequired"
        : !d.noBarcode && !validGtin(d.ean)
          ? "eanInvalid"
          : !d.noBarcode && isInternalCode(d.ean) && d.ean.trim() !== ownCode
            ? "internalCodeTyped"
            : reported && num(d.abv) == null
              ? "abvRequired"
              : reported && isAlcoholFreeAbv(num(d.abv))
                ? "alcoholFree"
                : isVolume && !int(d.volumeMl)
                  ? "calibrationNoVolume"
                  : reported && !isVolume && !int(d.volumeMl)
                    ? "sizeRequired"
                    : num(d.costPrice) == null
                      ? "costRequired"
                      : null;

  /** Why the save button is dead, in one sentence, or null. Shown for every product kind so an empty box is never unexplained. */
  const blocker = blockerFault
    ? t(`fault.${blockerFault}`)
    : sbFault
      ? t("products.field.systembolagetIdInvalid")
      : null;

  async function save() {
    const body: CreateStockProduct = {
      // Ignored on an edit: a product stays in the stock it was made in.
      stock,
      name: d.name.trim(),
      kind: isVolume ? "VOLUME" : "UNIT",
      groupId: d.groupId || undefined,
      category: reported ? d.category : undefined,
      // The button is dead until `blocker` is null, so the fallback below is for the compiler.
      abv: reported ? (num(d.abv) ?? 0) : undefined,
      volumeMl: int(d.volumeMl) ?? null,
      // Stored with the pant included, which is what the stock is valued at (docs/stock.md). Empty pant is none.
      costPriceOre: sekToOre(num(d.costPrice) ?? 0) + sekToOre(num(d.deposit) ?? 0),
      depositOre: sekToOre(num(d.deposit) ?? 0),
      // Null, not undefined, when cleared: undefined in a PATCH means "leave it alone".
      shelfLifeMonths: int(d.shelfLifeMonths) || null,
      // Said to have none: the route gives it the section's own (or keeps the one it has), so nothing is sent for the field.
      ean: d.noBarcode ? undefined : d.ean.trim(),
      noBarcode: d.noBarcode || undefined,
      // Reduced to the article number (the route takes only digits). Null clears the column, undefined leaves it alone in a PATCH.
      systembolagetId: reported ? parseSystembolagetId(d.systembolagetId) : null,
      // Always sent, empty list included: on a PATCH that takes the last tag off.
      tags: d.tags,
      // Made from a receipt line: its name, so the next receipt matches it (lib/stock/receipt.ts).
      ...(!product && seed?.receiptName && { receiptNames: [seed.receiptName] }),
    };
    const saved = await mutate<{ id: string }>(
      product ? `/api/stock/products/${product.id}` : "/api/stock/products",
      {
        method: product ? "PATCH" : "POST",
        body,
        error: t("products.saveFailed"),
        success: t("products.saved"),
      },
    );
    if (saved === null) return;
    if (!product && saved.id) onCreated?.(saved.id);
    onClose();
  }

  if (step === "source") {
    return (
      <Modal label={t("products.new")} onClose={onClose} className="max-w-2xl">
        <ModalHeader title={t("products.new")} />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-inset py-4">
          <Field
            label={t("products.systembolaget.link")}
            error={
              fetchError ??
              (link.trim() !== "" && !linkId
                ? t("products.field.systembolagetIdInvalid")
                : undefined)
            }
          >
            <Input
              value={link}
              onChange={(e) => {
                setLink(e.target.value);
                setFetchError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void fetchFromSystembolaget();
                }
              }}
              placeholder={t("products.systembolaget.linkPlaceholder")}
              autoFocus
            />
          </Field>
        </div>
        <ModalFooter>
          <div className="ml-auto flex items-center gap-2">
            <Button iconOnly={t("cancel")} variant="secondary" onClick={onClose}>
              <IconX className="size-4" />
            </Button>
            <Button variant="secondary" onClick={() => setStep("form")}>
              <IconPencil className="size-4" />
              {t("products.systembolaget.manual")}
            </Button>
            <Button onClick={fetchFromSystembolaget} disabled={!linkId} loading={fetching}>
              <IconSearch className="size-4" />
              {t("products.systembolaget.fetch")}
            </Button>
          </div>
        </ModalFooter>
      </Modal>
    );
  }

  return (
    <Modal label={t("products.new")} onClose={onClose} className="max-w-2xl">
      <ModalHeader title={product ? product.name : t("products.new")} />
      {/* Six columns from sm: the short fields share a row (halves where the drink type is filed, thirds in the café), so the whole
          product fits without scrolling. Required ones carry the star, and what is missing stands by the button. */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-inset py-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
          <div className="sm:col-span-6">
            <Field label={t("products.field.name")} requirement="required">
              <Input value={d.name} onChange={(e) => set("name", e.target.value)} autoFocus />
            </Field>
          </div>

          <div className={cn("space-y-2", reported ? "sm:col-span-3" : "sm:col-span-6")}>
            {d.noBarcode ? (
              <FieldGroup label={t("products.field.ean")}>
                <p className="rounded-control border border-border bg-surface px-3 py-2 text-sm text-muted">
                  {ownCode ? t("barcode.ownCode", { code: ownCode }) : t("barcode.willGetOwn")}
                </p>
              </FieldGroup>
            ) : (
              <FieldGroup label={t("products.field.ean")} requirement="required">
                <SuffixedInput
                  inputMode="numeric"
                  // An unnamed numeric box wanting thirteen digits looks like a card number to password managers.
                  // `autoComplete="off"` is often ignored, so 1Password's own opt-out is set too.
                  name="product-ean"
                  autoComplete="off"
                  data-1p-ignore
                  value={d.ean}
                  onChange={(e) => set("ean", e.target.value.replace(/[^0-9]/g, ""))}
                  inputClassName="tabular-nums"
                  placeholder="7312040017072"
                  aria-label={t("products.field.ean")}
                  suffix={
                    <FieldAction label={t("scan.action")} onClick={() => setScanning(true)}>
                      <IconScan />
                    </FieldAction>
                  }
                />
              </FieldGroup>
            )}
            <div ref={noBarcodeRef} className="space-y-2">
              <Checkbox
                checked={d.noBarcode || askingNoBarcode}
                onChange={() => {
                  if (!(d.noBarcode || askingNoBarcode)) setAskingNoBarcode(true);
                  else {
                    setAskingNoBarcode(false);
                    // Back to typing one: the section's own code would be refused as typed.
                    setD((p) => ({
                      ...p,
                      noBarcode: false,
                      ean: isInternalCode(p.ean) ? "" : p.ean,
                    }));
                  }
                }}
                label={t("barcode.none")}
              >
                {t("barcode.none")}
              </Checkbox>
              {askingNoBarcode && !d.noBarcode && (
                // A question about the field above, under it: no box (docs/layout.md).
                <div>
                  <Issue>{t("barcode.confirm")}</Issue>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => answerNoBarcode(true)}>
                      <IconCheck className="size-4" />
                      {t("barcode.confirmYes")}
                    </Button>
                    <Button
                      iconOnly={t("barcode.confirmNo")}
                      size="sm"
                      variant="secondary"
                      onClick={() => answerNoBarcode(false)}
                    >
                      <IconX className="size-4" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
          {reported && (
            <div className="sm:col-span-3">
              <Field
                label={t("products.field.systembolagetId")}
                error={sbFault ? t("products.field.systembolagetIdInvalid") : undefined}
                requirement="optional"
              >
                <Input
                  value={d.systembolagetId}
                  onChange={(e) => set("systembolagetId", e.target.value)}
                  // A pasted link is shortened to its article number on leaving, so what was read is visible.
                  onBlur={() => {
                    const id = parseSystembolagetId(d.systembolagetId);
                    if (id && id !== d.systembolagetId) set("systembolagetId", id);
                  }}
                  placeholder={t("products.field.systembolagetIdPlaceholder")}
                  className="tabular-nums"
                />
              </Field>
            </div>
          )}

          {reported && (
            <>
              <div className="sm:col-span-3">
                <FieldGroup
                  label={t("products.field.kind")}
                  // Only the unusual way says how it works: an open bottle is counted by how full it is.
                  hint={d.kind === "VOLUME" ? t("kindHint.VOLUME") : undefined}
                  requirement="required"
                >
                  <Combobox
                    value={d.kind}
                    onChange={(v) => set("kind", v as StockKind)}
                    options={KIND_OPTIONS.map((k) => ({
                      value: k,
                      label: t(`kindName.${k}`),
                    }))}
                    aria-label={t("products.field.kind")}
                  />
                </FieldGroup>
              </div>
              <div className="sm:col-span-3">
                <FieldGroup
                  label={t("products.field.category")}
                  // Fetched with a category that is not one drink type: say what Systembolaget calls it.
                  hint={
                    sbCategory
                      ? t("products.systembolaget.pickCategory", { category: sbCategory })
                      : undefined
                  }
                  requirement="required"
                >
                  {/* A searchable field: long names like "Alkoholdrycksliknande preparat" make a native select a scroll. */}
                  <Combobox
                    value={d.category}
                    // The type follows the drink type: it is where that drink type's accounts are.
                    onChange={(v) => {
                      setSbCategory(null);
                      setD((p) => ({
                        ...p,
                        category: v as DrinkCategory,
                        groupId: groupFor(groups, v as DrinkCategory),
                      }));
                    }}
                    options={CATEGORIES.map((c) => ({
                      value: c,
                      label: t(`category.${c}`),
                    }))}
                    searchPlaceholder={t("products.field.categorySearch")}
                    aria-label={t("products.field.category")}
                  />
                </FieldGroup>
              </div>
            </>
          )}

          {!reported && groups.length > 1 && (
            <div className="sm:col-span-6">
              <FieldGroup label={t("products.field.group")} requirement="required">
                <Combobox
                  value={d.groupId}
                  onChange={(v) => set("groupId", v)}
                  options={groups.map((g) => ({ value: g.id, label: g.name }))}
                  aria-label={t("products.field.group")}
                />
              </FieldGroup>
            </div>
          )}

          {reported && (
            <div className="sm:col-span-3">
              <Field label={t("products.field.abv")} requirement="required">
                {/* The unit is inside the box: the wrong reading (0,4 for 40 %) is a plausible number nothing downstream would question. */}
                <SuffixedInput
                  value={d.abv}
                  onChange={(e) => set("abv", e.target.value)}
                  inputMode="decimal"
                  placeholder="40"
                  aria-label={t("products.field.abv")}
                  inputClassName="tabular-nums"
                  suffix={
                    <span aria-hidden className="shrink-0 text-muted">
                      %
                    </span>
                  }
                />
              </Field>
            </div>
          )}
          <div className={reported ? "sm:col-span-3" : "sm:col-span-2"}>
            {/* One field whatever the kind: a can's size and a bottle's are the same question. */}
            <Field
              label={t("products.field.volumeMl")}
              requirement={reported || isVolume ? "required" : "optional"}
            >
              <Input
                value={d.volumeMl}
                onChange={(e) => set("volumeMl", e.target.value)}
                inputMode="numeric"
              />
            </Field>
          </div>

          <div className={reported ? "sm:col-span-3" : "sm:col-span-2"}>
            <Field
              label={t("products.field.cost")}
              hint={t("products.field.costHint")}
              requirement="required"
            >
              <AmountInput width="full" value={d.costPrice} onChange={(v) => set("costPrice", v)} />
            </Field>
          </div>
          <div className={reported ? "sm:col-span-3" : "sm:col-span-2"}>
            {/* Its own figure, as on the invoice. Added to the price when saved, since the stock is valued with pant. */}
            <Field label={t("products.field.deposit")} requirement="optional">
              <AmountInput
                width="full"
                value={d.deposit}
                onChange={(v) => set("deposit", v)}
                placeholder="0,00"
              />
            </Field>
          </div>
          <div className={reported ? "sm:col-span-3" : "sm:col-span-2"}>
            <Field label={t("products.field.shelfLife")} requirement="optional">
              <Input
                value={d.shelfLifeMonths}
                onChange={(e) => set("shelfLifeMonths", e.target.value)}
                inputMode="numeric"
                placeholder={t("products.field.shelfLifePlaceholder")}
                className="tabular-nums"
              />
            </Field>
          </div>

          <div className="sm:col-span-6">
            <FieldGroup label={t("products.field.tags")} requirement="optional">
              <div className="space-y-2">
                <TagChips
                  tags={d.tags}
                  onRemove={(tag) =>
                    set(
                      "tags",
                      d.tags.filter((x) => x !== tag),
                    )
                  }
                  removeLabel={(tag) => t("products.field.tagRemove", { tag })}
                />
                {/* A picker that also invents. Resets to empty after each pick, since it holds the next thing to add. */}
                <Combobox
                  value=""
                  onChange={addTag}
                  options={tagOptions.map((tag) => ({ value: tag, label: tag }))}
                  onCreate={addTag}
                  createLabel={(text) =>
                    tooLong(text)
                      ? t("products.field.tagTooLong", { max: MAX_TAG })
                      : t("products.field.tagCreate", { tag: text })
                  }
                  placeholder={
                    tagsFull
                      ? t("products.field.tagsFull", { max: MAX_TAGS })
                      : t("products.field.tagAdd")
                  }
                  searchPlaceholder={t("products.field.tagSearch")}
                  emptyText={t("products.field.tagsNone")}
                  disabled={tagsFull}
                  aria-label={t("products.field.tags")}
                />
              </div>
            </FieldGroup>
          </div>
        </div>
      </div>

      {/* The reason travels with the button. See ModalFooter. */}
      <ModalFooter blocker={blocker}>
        <div className="ml-auto flex items-center gap-2">
          <Button iconOnly={t("cancel")} variant="secondary" onClick={onClose}>
            <IconX className="size-4" />
          </Button>
          <Button onClick={save} disabled={Boolean(blocker)} loading={pending !== null}>
            <IconCheck className="size-4" />
            {t("save")}
          </Button>
        </div>
      </ModalFooter>

      {scanning && (
        <BarcodeScanner
          onCode={(code) => {
            set("ean", code);
            setScanning(false);
          }}
          onCancel={() => setScanning(false)}
        />
      )}
    </Modal>
  );
}
