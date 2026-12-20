"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { IconMenu } from "../ui/icons";
import { PlainButton } from "../ui/button";
import { NavCount } from "./nav-count";
import { cn } from "@/lib/ui/utils";

export type TabBarItem = {
  href: string;
  /** Key under nav.tab: a word short enough for a fifth of a phone. */
  label: string;
  icon: (p: { className?: string }) => React.ReactNode;
  active: boolean;
  count: number;
};

const TAB =
  "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium";

/**
 * The phone's way between sections: four places a thumb reaches, and Mer for the whole menu. Always there, so it
 * never moves under the reader's finger. Its height is `--tab-bar` (globals.css), which docked bars stand on.
 */
export function TabBar({
  items,
  moreActive,
  moreWaiting,
  menuOpen,
  onMore,
  onNavigate,
}: {
  items: TabBarItem[];
  moreActive: boolean;
  moreWaiting: boolean;
  menuOpen: boolean;
  onMore: () => void;
  /** A tab tapped with the menu open closes it. */
  onNavigate: () => void;
}) {
  const t = useTranslations("nav");
  return (
    <nav
      aria-label={t("mainNav")}
      // Floating and rounded, inset and edged (the ring in --shadow-card) as the page's cards are, and lifted (it is over a card of its own colour) (globals.css, "Cards on the phone"), over the
      // home indicator rather than around it.
      className="fixed inset-x-4 bottom-(--tab-bar-gap) z-30 flex h-14 rounded-panel bg-background/90 shadow-[var(--shadow-card),0_10px_30px_-6px_rgb(0_0_0/0.35)] backdrop-blur-xl md:hidden print:hidden"
    >
      {items.map(({ href, label, icon: Icon, active, count }) => (
        <Link
          key={href}
          href={href}
          onClick={onNavigate}
          aria-current={active && !menuOpen ? "page" : undefined}
          className={cn(TAB, active && !menuOpen ? "text-foreground" : "text-muted")}
        >
          <span className="relative">
            <Icon className={cn("size-6", active && !menuOpen && "text-action-from")} />
            {count > 0 && <NavCount count={count} overlay className="absolute -right-2.5 -top-1" />}
          </span>
          <span className="max-w-full truncate px-1">{t(`tab.${label}`)}</span>
        </Link>
      ))}
      <PlainButton
        type="button"
        onClick={onMore}
        aria-expanded={menuOpen}
        className={cn(TAB, moreActive || menuOpen ? "text-foreground" : "text-muted")}
      >
        <span className="relative">
          <IconMenu className={cn("size-6", (moreActive || menuOpen) && "text-action-from")} />
          {moreWaiting && !menuOpen && (
            <span
              aria-hidden
              className="absolute -right-1 -top-0.5 size-2.5 rounded-full bg-action-to ring-2 ring-background"
            />
          )}
        </span>
        <span>{t("more")}</span>
      </PlainButton>
    </nav>
  );
}
