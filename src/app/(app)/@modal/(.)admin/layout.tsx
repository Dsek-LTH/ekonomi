"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Modal } from "@/components/ui/modal";
import { IconChevronLeft, IconX } from "@/components/ui/icons";
import {
  SETTINGS_ROOT,
  firstSettingsHref,
  sectionOf,
  settingsGroupsFor,
} from "@/components/shell/settings-sections";
import { useRole } from "@/components/shell/role-context";
import { useCloseOverlay } from "@/components/shell/route-history";
import { useProgressRouter } from "@/components/shell/route-progress";
import { SettingsTitleSlot } from "@/components/shell/settings-title";
import {
  SettingsDirtyCtx,
  SettingsLeaveCtx,
  SettingsFooterSlot,
  useConfirmLeave,
} from "@/components/settings/settings-draft";
import { isPlainClick } from "@/lib/ui/plain-click";
import { navIconClass, navRowClass, SETTINGS_SIDEBAR_CARD } from "@/components/shell/nav-style";
import { cn } from "@/lib/ui/utils";

export default function SettingsOverlayLayout({ children }: { children: React.ReactNode }) {
  const t = useTranslations("nav");
  const tAdmin = useTranslations("admin.index");
  const tCommon = useTranslations("common");
  const pathname = usePathname();
  const router = useProgressRouter();
  const backToApp = useCloseOverlay(SETTINGS_ROOT, "/dashboard");
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [footerSlot, setFooterSlot] = useState<HTMLElement | null>(null);
  const { user } = useRole();
  // A settings page with unsaved changes says so here (SettingsForm). Every way out of the page asks through `leave`:
  // a section, closing, the record's back arrow and SettingsLink. Nothing watches for clicks.
  const [dirty, setDirty] = useState(false);
  const confirmLeave = useConfirmLeave();
  const leave = useCallback(
    (go: () => void) => {
      if (!dirty) return go();
      void confirmLeave().then((ok) => {
        if (ok) go();
      });
    },
    [dirty, confirmLeave],
  );
  const close = () => leave(backToApp.close);

  const groups = settingsGroupsFor(user.capabilities);
  const first = firstSettingsHref(user.capabilities);

  // From sm the sidebar lists the sections, so the /admin grid is replaced before paint.
  const atRoot = pathname === SETTINGS_ROOT;
  // A record under a section (`/admin/users/[id]`) has its own back arrow in the bar, to the section's list.
  const section = sectionOf(pathname);
  const atRecord = section !== null && pathname !== section.href;
  useLayoutEffect(() => {
    if (atRoot && window.matchMedia("(min-width: 640px)").matches) {
      router.replace(first);
    }
  }, [atRoot, router, first]);

  // Every page starts at its top. The column is the same one for them all, and kept how far down the last was scrolled.
  const columnRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    columnRef.current?.scrollTo(0, 0);
  }, [pathname]);

  // Replace rather than push so Back leaves settings in one press. Modified or non-left clicks must reach the real href.
  const switchSection = (href: string) => (e: React.MouseEvent) => {
    if (e.defaultPrevented || !isPlainClick(e)) return;
    e.preventDefault();
    if (href !== pathname) leave(() => router.replace(href));
  };

  return (
    <Modal
      variant="large"
      label={tAdmin("title")}
      onClose={close}
      className="bg-canvas! sm:rounded-around-2!"
    >
      <div className="flex h-full min-h-0">
        {/* The app's own sidebar again: a rounded card, in grey rather than pink. Its groups have titles, as the sections are many. */}
        <nav
          aria-label={t("settings")}
          className={cn(
            "my-2 ml-2 hidden w-64 shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain p-2 sm:flex",
            SETTINGS_SIDEBAR_CARD,
          )}
        >
          {groups.map((g) => (
            <div
              key={g.label}
              role="group"
              aria-label={tAdmin(`group.${g.label}`)}
              className="flex flex-col gap-0.5"
            >
              {/* Ink let through rather than the muted grey, which is too faint on this ground. */}
              <p aria-hidden className="px-2 pt-1 pb-1 text-xs font-medium text-foreground/70">
                {tAdmin(`group.${g.label}`)}
              </p>
              {g.sections.map((s) => {
                const Icon = s.icon;
                const active = section?.href === s.href;
                return (
                  <Link
                    key={s.href}
                    href={s.href}
                    onClick={switchSection(s.href)}
                    aria-current={active ? "page" : undefined}
                    className={navRowClass(active)}
                  >
                    <Icon className={navIconClass(active)} />
                    <span className="min-w-0 flex-1 truncate">{t(s.label)}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bar and page share the page's grey, so only the sidebar and the cards read as surfaces. */}
        <div
          ref={columnRef}
          className="flex min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-canvas"
        >
          <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 bg-canvas pl-4 pr-2.5 sm:pl-8">
            {!atRoot && !atRecord && (
              <Link
                href={SETTINGS_ROOT}
                onClick={switchSection(SETTINGS_ROOT)}
                aria-label={t("settings")}
                className="-ml-2 flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground sm:hidden"
              >
                <IconChevronLeft className="size-5" />
              </Link>
            )}
            <div ref={setTitleSlot} className="min-w-0 flex-1" />
            <Link
              href={backToApp.href}
              onClick={(e) => {
                if (!isPlainClick(e)) return;
                e.preventDefault();
                close();
              }}
              aria-label={tCommon("close")}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
            >
              <IconX className="size-5" />
            </Link>
          </header>

          <div className="mx-auto w-full flex-1 px-4 pt-2 pb-6 sm:px-8">
            <div className={cn(atRoot && "sm:hidden")}>
              <SettingsDirtyCtx.Provider value={setDirty}>
                <SettingsLeaveCtx.Provider value={leave}>
                  <SettingsTitleSlot.Provider value={titleSlot}>
                    <SettingsFooterSlot.Provider value={footerSlot}>
                      {children}
                    </SettingsFooterSlot.Provider>
                  </SettingsTitleSlot.Provider>
                </SettingsLeaveCtx.Provider>
              </SettingsDirtyCtx.Provider>
            </div>
          </div>

          {/* A page's save bar (SettingsForm) lands here: under the content, which grows to fill the column, so the
          bar is at the bottom of the overlay on a short page and sticks there on a long one. Empty, it takes no room. */}
          <div ref={setFooterSlot} className="sticky bottom-0 z-10 shrink-0 empty:hidden" />
        </div>
      </div>
    </Modal>
  );
}
