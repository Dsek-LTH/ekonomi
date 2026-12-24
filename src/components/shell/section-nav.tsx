"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useGoUp } from "@/components/shell/route-history";
import { useSettingsLeave } from "@/components/settings/settings-draft";
import { IconChevronLeft } from "@/components/ui/icons";
import {
  CLIP_LINE,
  PageTitle,
  SettingsTitleSlot,
  TitleOrBar,
} from "@/components/shell/settings-title";
import { usePhone } from "@/lib/ui/media";
import { useScrollStrip } from "@/lib/ui/scroll-strip";
import { cn } from "@/lib/ui/utils";
import { NavCount } from "./nav-count";
import { PageTabs, type PageTabsProps } from "@/components/ui/page-tabs";

export interface SectionNav {
  label: string;
  tabsLabel: string;
  tabs: {
    href: string;
    label: string;
    icon: (p: { className?: string }) => React.ReactNode;
    active: boolean;
    count: number;
  }[];
  root: boolean;
}

const Ctx = createContext<{
  nav: SectionNav | null;
  slot: HTMLElement | null;
  /** Beside the phone app bar's title: where a page's Mina/Alla goes there (page-shell.tsx). */
  titleSlot?: HTMLElement | null;
  reportOwn: (own: boolean | null) => void;
}>({
  nav: null,
  slot: null,
  reportOwn: () => {},
});
export const SectionNavProvider = Ctx.Provider;

/** The phone app bar's spot beside its title, or null where there is none (from md, in settings). */
export function usePhoneTitleSlot(): HTMLElement | null {
  const phone = usePhone();
  const { titleSlot } = useContext(Ctx);
  const inSettings = useContext(SettingsTitleSlot) !== undefined;
  return phone && !inSettings ? (titleSlot ?? null) : null;
}

export function SectionBand({
  section,
  own,
  slotRef,
}: {
  section: SectionNav;
  own: boolean;
  slotRef: (el: HTMLElement | null) => void;
}) {
  // Above the page's scrolling box, not in it (app-shell.tsx), so it never parts from the header. No shadow under it:
  // its own bottom rule is the divider. Navigation, so never on paper. Not on a phone either: there the section's
  // pages are in the menu (mobile-nav.tsx) and the app bar names the page. The heading stays for screen readers.
  // A lone tab leads nowhere, so a section of one page (Leverantörsfakturor) has the band only for its scope switch:
  // with nothing in the slot it is not drawn. In CSS, as the switch is portalled in by the page.
  const lone = section.tabs.length === 1;
  return (
    <>
      {own && (
        <h1 className="sr-only">
          {section.tabs.find((tab) => tab.active)?.label ?? section.label}
        </h1>
      )}
      <div
        data-guide-edge="top"
        className={cn(
          "hidden shrink-0 border-b border-border bg-background pl-6 pr-(--main-pr) print:hidden",
          lone ? "md:not-has-[[data-band-slot]:empty]:block" : "md:block",
        )}
      >
        <div className="relative flex h-11 items-stretch justify-between gap-4">
          <SectionTabs label={section.tabsLabel} tabs={section.tabs} />
          {/* pb-2 here and on the tabs: no line parts the band from the header, so the eye centres them between the
              header's buttons and the band's rule, 4px above the band's own middle. */}
          <div
            ref={slotRef}
            data-band-slot
            className="flex shrink-0 items-center pb-2 empty:hidden"
          />
        </div>
      </div>
    </>
  );
}

export function PageHeader({
  title,
  eyebrow,
  subtitle,
  back,
  right,
  aside,
  menu,
}: {
  /** Drawn only on a nested page (`back`), where it names the record. On a section's own page it is for screen readers. */
  title: React.ReactNode;
  /** A small line above the title (a record's reference and who it belongs to). */
  eyebrow?: React.ReactNode;
  subtitle?: React.ReactNode;
  back?: string;
  right?: React.ReactNode;
  aside?: React.ReactNode;
  menu?: React.ReactNode;
}) {
  const { nav, slot, reportOwn } = useContext(Ctx);
  const inSettings = useContext(SettingsTitleSlot) !== undefined;
  const phone = usePhone();
  const own = Boolean(nav) && !back;
  useLayoutEffect(() => {
    if (!nav) return;
    reportOwn(own);
    return () => reportOwn(null);
  }, [nav, own, reportOwn]);

  if (own) {
    return (
      <>
        {/* empty:hidden: a Mina/Alla portalled into the phone's app bar leaves this box empty. */}
        {right &&
          (phone ? (
            <div className="mb-4 empty:hidden">{right}</div>
          ) : (
            slot && createPortal(right, slot)
          ))}
        {subtitle && <p className="-mt-3 mb-6 text-lg font-medium tracking-tight">{subtitle}</p>}
      </>
    );
  }

  // In the settings overlay the title, and a record's back arrow, stand in the overlay's own bar (docs/settings.md).
  if (inSettings) {
    return (
      <>
        <TitleOrBar
          page={null}
          bar={
            <div className="flex min-w-0 items-center gap-1">
              {back && <BackLink href={back} />}
              <h1 className="min-w-0 truncate text-base font-semibold">{title}</h1>
              {menu && <div className="shrink-0">{menu}</div>}
            </div>
          }
        />
        {(subtitle || aside || right) && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            {subtitle && <p className="min-w-0 truncate text-sm text-muted">{subtitle}</p>}
            {(aside || right) && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {right}
                {aside}
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  // A page outside every section (Frågor & svar): no title, as the pages under a band have none. The
  // heading stays for screen readers, and the page's controls keep a line at the end. empty:hidden as above.
  if (!back) {
    return (
      <>
        <h1 className="sr-only">{title}</h1>
        {subtitle && <p className="mb-6 text-lg font-medium tracking-tight">{subtitle}</p>}
        {(right || aside || menu) && (
          <div className="mb-4 flex min-w-0 flex-wrap items-center justify-end gap-2 empty:hidden">
            {right}
            {aside}
            {menu}
          </div>
        )}
      </>
    );
  }

  const inBand = Boolean(nav) && !phone && slot;
  const end = (!nav || phone) && right;
  const row = (
    <div
      className={cn("flex items-start gap-1.5", !eyebrow && !(phone && (aside || end)) && "mb-6")}
    >
      {inBand && right && createPortal(right, slot)}
      <BackLink href={back} />
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
        <div className="col-start-1 row-start-1 min-w-0">
          <PageTitle>{title}</PageTitle>
        </div>
        {subtitle && (
          <p className="col-start-1 row-start-2 mt-1 text-lg font-medium tracking-tight">
            {subtitle}
          </p>
        )}
        {phone
          ? // On a phone the ⋯ stays on the title's line: under the controls it stood alone on a row of its own.
            menu && <div className="col-start-2 row-start-1 shrink-0">{menu}</div>
          : (aside || end || menu) && (
              <div className="col-span-2 row-start-3 mt-3 flex min-w-0 flex-wrap items-center justify-end gap-2 md:col-span-1 md:col-start-2 md:row-start-1 md:mt-0">
                {end}
                {aside}
                {menu}
              </div>
            )}
      </div>
    </div>
  );
  // On a phone the page's controls go under the whole title line, back arrow included, so they start where the
  // cards below do rather than indented past the arrow.
  const controls = phone && (aside || end) && (
    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 [&>*]:min-w-0 [&>*]:flex-1">
      {end}
      {aside}
    </div>
  );
  if (!eyebrow && !controls) return row;
  if (!eyebrow)
    return (
      <div className="mb-6">
        {row}
        {controls}
      </div>
    );
  // Over the title, past the back arrow (its 32px less its -6px margin, plus the 6px gap), so the two start together.
  return (
    <div className="mb-6">
      <p className={cn("mb-0.5 text-sm text-muted", CLIP_LINE, "pl-8")}>{eyebrow}</p>
      {row}
      {controls}
    </div>
  );
}

/**
 * A page's tabs (PageTabs). On a page whose title is the section band's, small pills on the page itself, below the
 * band and apart from it: as far from the band as from the content, so they sit centred between the two and do
 * not read as a second row of the band. On a page with a title of its own (a record behind a back
 * link, or no band at all), the underlined bar under that title.
 */
export function BandPageTabs({ back, pages }: { back?: string; pages: PageTabsProps }) {
  const { nav } = useContext(Ctx);
  if (nav && !back)
    return (
      // Up into the band's mb-6 (24px, every page's) so 12px sits on either side, the same above as below.
      <div className="-mt-3 mb-3">
        <PageTabs {...pages} variant="pills" />
      </div>
    );
  return (
    <div className="mb-4 border-b border-border">
      <PageTabs {...pages} />
    </div>
  );
}

export function PageHeaderSkeleton({
  back,
  right,
  title,
  aside,
}: {
  back: boolean;
  aside?: React.ReactNode;
  right?: React.ReactNode;
  title: React.ReactNode;
}) {
  const { nav } = useContext(Ctx);
  const inSettings = useContext(SettingsTitleSlot) !== undefined;
  if (nav && !back) return null;
  const end = !nav && right;
  // As PageHeader: no title on a section's own page, only its controls. Not on a phone, where they are in the app bar.
  if (!back && !inSettings) {
    if (!aside && !end) return null;
    return (
      <div className="mb-4 flex min-w-0 flex-wrap items-center justify-end gap-2 max-md:hidden">
        {end}
        {aside}
      </div>
    );
  }
  return (
    <div className="mb-6 flex items-start gap-1.5">
      {back && <div aria-hidden className="skeleton size-8 shrink-0 rounded-full" />}
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
        <div className="col-start-1 row-start-1 min-w-0">{title}</div>
        {(aside || end) && (
          <div className="col-span-2 row-start-2 mt-3 flex min-w-0 items-center justify-end gap-2 md:col-span-1 md:col-start-2 md:row-start-1 md:mt-0 md:flex-wrap">
            {end}
            {aside}
          </div>
        )}
      </div>
    </div>
  );
}

function SectionTabs({ label, tabs }: { label: string; tabs: SectionNav["tabs"] }) {
  const strip = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const current = tabs.findIndex((i) => i.active);
  const [pending, setPending] = useState<{ index: number; from: number } | null>(null);
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    setPending(null);
  }
  const active = pending && pending.from === current ? pending.index : current;
  const section = tabs.map((i) => i.href).join("|");
  const lastSection = useRef<string | null>(null);

  useLayoutEffect(() => {
    const ul = list.current;
    const el = line.current;
    if (!ul || !el) return;
    const place = (animate: boolean) => {
      const tab = active >= 0 ? (ul.children[active] as HTMLElement | undefined) : undefined;
      el.style.opacity = tab ? "1" : "0";
      if (!tab) return;
      if (!animate) el.style.transition = "none";
      el.style.transform = `translateX(${tab.offsetLeft}px)`;
      el.style.width = `${tab.offsetWidth}px`;
      if (!animate) {
        void el.offsetWidth;
        el.style.transition = "";
      }
    };
    place(lastSection.current === section);
    lastSection.current = section;
    const ro = new ResizeObserver(() => place(true));
    ro.observe(ul);
    return () => ro.disconnect();
  }, [section, active]);

  useScrollStrip(strip, active, list);

  return (
    <nav aria-label={label} className="-mb-px flex min-w-0 flex-1" data-tour="section-tabs">
      <div
        ref={strip}
        className="scroll-strip relative flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
      >
        <ul ref={list} className="flex items-stretch gap-1">
          {tabs.map((i, n) => {
            const Icon = i.icon;
            const shown = n === active;
            return (
              <li key={i.href} className="flex shrink-0">
                <Link
                  href={i.href}
                  aria-current={i.active ? "page" : undefined}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    if (n !== current) setPending({ index: n, from: current });
                  }}
                  className={cn(
                    "tab-line flex items-center gap-2 border-b-2 border-transparent px-3 pb-2 text-sm transition-colors",
                    shown
                      ? "font-medium text-foreground"
                      : "font-medium text-muted hover:border-border hover:text-foreground",
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  {i.label}
                  {i.count > 0 && <NavCount count={i.count} />}
                </Link>
              </li>
            );
          })}
        </ul>
        <span
          ref={line}
          aria-hidden
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-linear-to-r from-action-from to-action-to opacity-0 motion-safe:transition-[transform,width] motion-safe:duration-300 motion-safe:ease-[var(--ease-out-quint)]"
        />
      </div>
    </nav>
  );
}

/** Up to the page's parent (useGoUp), never to wherever you came from. In settings it asks first with unsaved changes. */
function BackLink({ href }: { href: string }) {
  const t = useTranslations("common");
  const goUp = useGoUp();
  const leave = useSettingsLeave();

  return (
    <Link
      href={href}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        leave(() => goUp(href));
      }}
      aria-label={t("back")}
      title={t("back")}
      className="-ml-1.5 flex size-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
    >
      <IconChevronLeft className="size-5" />
    </Link>
  );
}
