"use client";

import { useEffect, useRef, useState } from "react";
import { useEscape } from "@/lib/ui/escape";
import Link from "next/link";
import { navIconClass, navRowClass, SIDEBAR_CARD } from "./nav-style";
import { usePagePathname } from "./page-location";
import { useTranslations } from "next-intl";
import { useRole } from "./role-context";
import { ReceiptPanelColumn } from "../receipt/receipt-panel";
import { MobileNav } from "./mobile-nav";
import { TabBar, type TabBarItem } from "./tab-bar";
import { NavCount } from "./nav-count";
import { SectionBand, SectionNavProvider, type SectionNav } from "./section-nav";
import { AppHeader, FiscalYearPicker, type FiscalYears, type FortnoxLogin } from "./app-header";
import { FiscalYearProvider } from "./fiscal-year-context";
import { useGuides } from "./guide";
import {
  IconBalance,
  IconBank,
  IconBook,
  IconBox,
  IconBudget,
  IconCalendar,
  IconChart,
  IconCheck,
  IconChecklist,
  IconClock,
  IconCup,
  IconGear,
  IconGlass,
  IconGrid,
  IconHelp,
  IconIncome,
  IconInvoice,
  IconLedger,
  IconMail,
  IconPencil,
  IconPerson,
  IconPhone,
  IconReceipt,
  IconSend,
  IconSwap,
  IconTab,
  IconTerminal,
  IconTrend,
  IconTrophy,
} from "../ui/icons";
import {
  canSeeInvoices,
  canViewBookkeeping,
  canAccessBudget,
  canSeeUsers,
  canTriageInvoices,
  canViewStock,
  hasBoardTab,
  canBookkeep,
  canBookStock,
  canMoveStock,
  isAdmin,
} from "@/lib/domain/permissions";
import type { CurrentUser } from "@/lib/domain/types";
import { firstSettingsHref, SETTINGS_ROOT, SETTINGS_SECTIONS } from "./settings-sections";

import { carriedSection, owningRoute } from "@/lib/ui/routes";
import { useDismissOnOutside } from "@/lib/ui/dismiss";
import { cn } from "@/lib/ui/utils";
import { useLiveNavCounts } from "./nav-counts";

export type NavItem = {
  href: string;
  label: string;
  icon: (p: { className?: string }) => React.ReactNode;
  visible: (user: CurrentUser) => boolean;
};

export type NavGroup = {
  label: string;
  icon: (p: { className?: string }) => React.ReactNode;
  items: NavItem[];
};

const ALL = () => true;

const OVERVIEW: NavItem = { href: "/dashboard", label: "overview", icon: IconGrid, visible: ALL };

// Översikt's tabs. The sidebar keeps one Översikt row: the tabs are its pages, in the band.
const LEADERBOARD: NavItem = {
  href: "/dashboard/leaderboard",
  label: "leaderboard",
  icon: IconTrophy,
  visible: ALL,
};
const OVERVIEW_GROUP: NavGroup = {
  label: "overview",
  icon: IconGrid,
  items: [{ ...OVERVIEW, label: "todo", icon: IconCheck }, LEADERBOARD],
};

// The Inkorg, under Översikt: what has come in and is not an invoice yet, for whoever sorts it.
const INBOX: NavItem = {
  href: "/inbox",
  label: "invoiceInbox",
  icon: IconMail,
  visible: (u) => canTriageInvoices(u.capabilities) || isAdmin(u.capabilities),
};

const HELP: NavItem = { href: "/faq", label: "faq", icon: IconHelp, visible: ALL };

const SETTINGS: NavItem = {
  href: SETTINGS_ROOT,
  label: "settings",
  icon: IconGear,
  visible: (u) => canSeeUsers(u.capabilities),
};

const NAV_GROUPS: NavGroup[] = [
  {
    label: "groupExpenses",
    icon: IconReceipt,
    items: [
      { href: "/expenses", label: "expenses", icon: IconReceipt, visible: ALL },
      {
        href: "/bank",
        label: "bank",
        icon: IconBank,
        visible: (u) =>
          u.holdsCard || u.roles.includes("RESULTATANSVARIG") || canViewBookkeeping(u.capabilities),
      },
    ],
  },
  {
    label: "groupInvoices",
    icon: IconInvoice,
    items: [
      {
        href: "/invoices",
        label: "invoices",
        icon: IconInvoice,
        visible: (u) => canSeeInvoices(u.capabilities),
      },
    ],
  },
  {
    label: "groupIncome",
    icon: IconIncome,
    items: [
      {
        href: "/income/zettle",
        label: "incomeZettle",
        icon: IconTerminal,
        visible: (u) => canViewBookkeeping(u.capabilities),
      },
      {
        href: "/income/swish",
        label: "incomeSwish",
        icon: IconPhone,
        visible: (u) => canViewBookkeeping(u.capabilities),
      },
    ],
  },
  {
    label: "groupBookkeeping",
    icon: IconBook,
    // The year's closing in its three parts, as section tabs like every other area. The year is the header's.
    items: [
      {
        href: "/closing",
        label: "closingChecklist",
        icon: IconChecklist,
        visible: (u) => canViewBookkeeping(u.capabilities),
      },
      {
        href: "/closing/vouchers",
        label: "closingVouchers",
        icon: IconLedger,
        visible: (u) => canViewBookkeeping(u.capabilities),
      },
      {
        href: "/closing/accounts",
        label: "closingAccounts",
        icon: IconBalance,
        visible: (u) => canViewBookkeeping(u.capabilities),
      },
    ],
  },
  {
    label: "groupBudget",
    icon: IconBudget,
    items: [
      {
        href: "/budget",
        label: "budget",
        icon: IconBudget,
        visible: (u) => canAccessBudget(u.capabilities),
      },
      {
        href: "/ledger",
        label: "outcome",
        icon: IconChart,
        visible: ALL,
      },
    ],
  },
  {
    label: "groupStock",
    icon: IconGlass,
    items: [
      {
        href: "/stock/alcohol",
        label: "stock",
        icon: IconBox,
        visible: (u) => canViewStock(u.capabilities, "alcohol"),
      },
      {
        href: "/stock/alcohol/events",
        label: "stockEvents",
        icon: IconCalendar,
        visible: (u) => canViewStock(u.capabilities, "alcohol"),
      },
      // The stock's vouchers to Fortnox, for bookkeepers (docs/stock.md).
      {
        href: "/stock/alcohol/bookkeeping",
        label: "stockBookkeeping",
        icon: IconBook,
        visible: (u) => canBookStock(u.capabilities),
      },
      {
        href: "/stock/alcohol/history",
        label: "stockHistory",
        icon: IconClock,
        visible: (u) => canViewStock(u.capabilities, "alcohol"),
      },
      // Its figures over a period, a page of its own beside the movements (docs/navigation.md).
      {
        href: "/stock/alcohol/stats",
        label: "stockStats",
        icon: IconTrend,
        visible: (u) => canViewStock(u.capabilities, "alcohol"),
      },
    ],
  },
  // The café's stock: its own group, because its people and its pages are not the bar's (docs/stock.md).
  {
    label: "groupCafeStock",
    icon: IconCup,
    items: [
      // Products first, so the group opens on the stock itself.
      {
        href: "/stock/cafe",
        label: "cafeStock",
        icon: IconBox,
        visible: (u) => canViewStock(u.capabilities, "cafe"),
      },
      {
        href: "/stock/cafe/move",
        label: "cafeMove",
        icon: IconSwap,
        visible: (u) => canMoveStock(u, "cafe"),
      },
      {
        href: "/stock/cafe/bookkeeping",
        label: "stockBookkeeping",
        icon: IconBook,
        visible: (u) => canBookStock(u.capabilities),
      },
      {
        href: "/stock/cafe/history",
        label: "cafeStockHistory",
        icon: IconClock,
        visible: (u) => canViewStock(u.capabilities, "cafe"),
      },
      // Its figures over a period, a page of its own beside the movements (docs/navigation.md).
      {
        href: "/stock/cafe/stats",
        label: "cafeStockStats",
        icon: IconTrend,
        visible: (u) => canViewStock(u.capabilities, "cafe"),
      },
    ],
  },
  // Styrelseborder: the board's tab in the café stock. A member logs on one page, which links to their own tab. The
  // treasury has everybody's under Notor.
  {
    label: "groupBoard",
    icon: IconTab,
    items: [
      {
        href: "/board",
        label: "boardLog",
        icon: IconPencil,
        visible: (u) => hasBoardTab(u.capabilities) || canBookkeep(u.capabilities),
      },
      {
        href: "/board/invoices",
        label: "boardInvoices",
        icon: IconSend,
        visible: (u) => canViewBookkeeping(u.capabilities),
      },
    ],
  },
];

const PROFILE: NavItem = { href: "/profile", label: "profile", icon: IconPerson, visible: ALL };
const PROFILE_GROUP: NavGroup = {
  label: "profile",
  icon: IconPerson,
  items: [PROFILE],
};

/**
 * The phone's tab bar, in this order: the first four groups the reader has. A member gets Översikt, Utlägg, Budget and
 * Profil; the treasury its working places. Everything else is under Mer, the whole menu.
 */
const TAB_ORDER: { group: string; tab: string }[] = [
  { group: "overview", tab: "overview" },
  { group: "groupExpenses", tab: "expenses" },
  { group: "groupInvoices", tab: "invoices" },
  { group: "groupStock", tab: "stock" },
  { group: "groupCafeStock", tab: "cafe" },
  { group: "groupBoard", tab: "board" },
  { group: "groupBudget", tab: "budget" },
  { group: "groupBookkeeping", tab: "closing" },
  { group: "groupIncome", tab: "income" },
  { group: "profile", tab: "profile" },
];
const TAB_COUNT = 4;

const SECTION_LABELS: Record<string, string> = Object.fromEntries(
  [
    OVERVIEW,
    LEADERBOARD,
    INBOX,
    HELP,
    SETTINGS,
    ...NAV_GROUPS.flatMap((g) => g.items),
    PROFILE,
    ...SETTINGS_SECTIONS,
  ].map((item) => [item.href, item.label]),
);

const sectionHref = (path: string): string | null => owningRoute(path, Object.keys(SECTION_LABELS));

export function AppShell({
  children,
  fortnox,
  counts: seededCounts,
  fiscal,
}: {
  children: React.ReactNode;
  fortnox?: FortnoxLogin;
  counts: Record<string, number>;
  fiscal: FiscalYears | null;
}) {
  const pathname = usePagePathname();
  const { user } = useRole();
  const counts = useLiveNavCounts(seededCounts);
  const t = useTranslations("nav");
  const [navOpen, setNavOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);
  const navToggleRef = useRef<HTMLButtonElement>(null);

  const [menuOpen, setMenuOpen] = useState(false);

  const [sectionSlot, setSectionSlot] = useState<HTMLElement | null>(null);
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [pageOwn, setPageOwn] = useState<boolean | null>(null);

  useEscape(menuOpen, () => setMenuOpen(false));
  useEscape(navOpen && !menuOpen, () => setNavOpen(false));
  useDismissOnOutside(navOpen, [navRef, navToggleRef], () => setNavOpen(false));

  const { hold } = useGuides();
  const navShown = navOpen || hold === "nav";
  const menuShown = menuOpen || hold === "phone-menu";

  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [menuOpen]);

  const closeNav = () => {
    setMenuOpen(false);
    setNavOpen(false);
  };

  const [lit, setLit] = useState<{ path: string; section: string | null }>(() => ({
    path: pathname,
    section: sectionHref(pathname),
  }));
  let activeSection = lit.section;
  if (lit.path !== pathname) {
    activeSection = carriedSection(pathname, lit.section, Object.keys(SECTION_LABELS));
    setLit({ path: pathname, section: activeSection });
  }
  const isActive = (href: string) => href === activeSection;
  // The sidebar's Översikt row stands for both its tabs.
  const navActive = (href: string) =>
    isActive(href) || (href === OVERVIEW.href && isActive(LEADERBOARD.href));

  const navLink = (item: NavItem) =>
    navRow({
      // Straight to the first section: by way of the root, the settings opened empty and then moved on to it.
      href: item === SETTINGS ? firstSettingsHref(user.capabilities) : item.href,
      label: t(item.label),
      icon: item.icon,
      active: navActive(item.href),
      count: counts[item.href] ?? 0,
      tour: item === SETTINGS ? "nav-settings" : undefined,
    });

  const navRow = ({
    href,
    label,
    icon: Icon,
    active,
    count,
    tour,
  }: {
    href: string;
    label: string;
    icon: NavItem["icon"];
    active: boolean;
    count: number;
    tour?: string;
  }) => {
    return (
      <Link
        key={href}
        href={href}
        onClick={closeNav}
        data-tour={tour}
        aria-current={active ? "page" : undefined}
        className={navRowClass(active)}
      >
        <Icon className={navIconClass(active)} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count > 0 && (
          // White on the sidebar's pink, where its own pink would be lost. On the white row it keeps it.
          <NavCount
            count={count}
            className={active ? undefined : "bg-white/70! dark:bg-white/15!"}
          />
        )}
      </Link>
    );
  };

  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((i) => i.visible(user)),
  })).filter((group) => group.items.length > 0);

  // A section's tabs stand only on pages beneath one of them. The sidebar keeps the section you came from lit on a
  // record (carriedSection), but an invoice opened from Översikt is not one of Översikt's pages, so no band.
  const ownRoute = sectionHref(pathname);
  // A section of one page has a band too, but it is drawn only while the page has a scope switch in it (SectionBand).
  const tabSection =
    [...groups, OVERVIEW_GROUP].find(
      (g) => g.items.some((i) => isActive(i.href)) && g.items.some((i) => i.href === ownRoute),
    ) ?? null;
  const sectionNav: SectionNav | null = tabSection && {
    label: t(tabSection.label),
    tabsLabel: t("sectionTabs"),
    tabs: tabSection.items.map((i) => ({
      href: i.href,
      label: t(i.label),
      icon: i.icon,
      active: isActive(i.href),
      count: counts[i.href] ?? 0,
    })),
    root: tabSection.items.some((i) => i.href === pathname),
  };

  const tabGroups = TAB_ORDER.flatMap(({ group, tab }) => {
    const g = [OVERVIEW_GROUP, ...groups, PROFILE_GROUP].find((x) => x.label === group);
    return g ? [{ group: g, tab }] : [];
  });
  const shownTabs = tabGroups.slice(0, TAB_COUNT);
  const hiddenTabs = tabGroups.slice(TAB_COUNT);
  // A tab opens its group's first page, so it carries that page's count. The group's other pages are reached through
  // Mer, which wears the dot for them.
  const waitingIn = (items: NavItem[]) => items.some((i) => (counts[i.href] ?? 0) > 0);
  const tabItems: TabBarItem[] = shownTabs.map(({ group, tab }) => ({
    href: group.items[0].href,
    label: tab,
    icon: group.icon,
    active: group.items.some((i) => isActive(i.href)),
    count: counts[group.items[0].href] ?? 0,
  }));
  const moreActive = activeSection !== null && !tabItems.some((i) => i.active);
  const moreWaiting =
    hiddenTabs.some(({ group }) => waitingIn(group.items)) ||
    shownTabs.some(({ group }) => waitingIn(group.items.slice(1)));

  const sectionKey = activeSection === null ? null : SECTION_LABELS[activeSection];
  const section = sectionKey ? t(sectionKey) : null;

  return (
    // Clip, not hidden: a hidden box can still be scrolled from script. Next scrolls a new page into view with
    // scrollIntoView, which moved this frame too, leaving the page and the receipt panel shifted up with no way back.
    <div className="flex min-h-dvh flex-col md:h-screen md:overflow-clip print:block print:h-auto print:overflow-visible">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-control focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-[var(--shadow-card)] focus:bg-action-from focus:text-on-action"
      >
        {t("skipToContent")}
      </a>

      <MobileNav
        open={menuShown}
        onClose={closeNav}
        overview={OVERVIEW}
        leaderboard={LEADERBOARD}
        inbox={INBOX.visible(user) ? INBOX : null}
        groups={groups}
        settings={SETTINGS.visible(user) ? SETTINGS : null}
        isActive={isActive}
        counts={counts}
        user={user}
        fortnox={fortnox}
      />

      <AppHeader
        user={user}
        fortnox={fortnox}
        fiscal={fiscal}
        navOpen={navShown}
        navToggleRef={navToggleRef}
        onToggleNav={() => setNavOpen(!navOpen)}
        waiting={Object.values(counts).some((n) => n > 0)}
      />

      <div className="relative flex min-h-0 flex-1 print:block">
        {/* A rounded card with a gap to the window's edges, lifted off the page by its shadow alone, with no border. A step
        under the header, so none of the shadow falls on that. A pink ground, solid: white was lost over white cards, and
        a grey one would be the page's own. */}
        <div
          id="app-nav"
          ref={navRef}
          inert={!navShown}
          className={cn(
            "absolute bottom-2 left-2 top-1 z-29 hidden w-64 print:hidden md:block",
            "transition-[translate,visibility] duration-250 ease-out",
            // Its own width and the gap beside it, and out of reach of its shadow.
            navShown ? "translate-x-0" : "invisible -translate-x-[calc(100%+2rem)]",
          )}
        >
          <aside
            className={cn(
              "flex h-full w-64 flex-col overflow-hidden shadow-[var(--shadow-pop)]",
              SIDEBAR_CARD,
            )}
          >
            <nav
              aria-label={t("mainNav")}
              className="flex flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain p-2"
            >
              <div className="flex flex-col gap-0.5">
                {navLink(OVERVIEW)}
                {INBOX.visible(user) && navLink(INBOX)}
              </div>
              <div className="flex flex-col gap-0.5">
                {groups.map((group) =>
                  navRow({
                    href: group.items[0].href,
                    label: t(group.label),
                    icon: group.icon,
                    active: group.items.some((i) => isActive(i.href)),
                    count: group.items.reduce((n, i) => n + (counts[i.href] ?? 0), 0),
                    tour: `nav-group:${group.label}`,
                  }),
                )}
              </div>
              {SETTINGS.visible(user) && (
                <div className="mt-auto flex flex-col gap-0.5 pt-4">{navLink(SETTINGS)}</div>
              )}
            </nav>
          </aside>
        </div>

        {/* The section band stands outside the scrolling box, above it. Inside it, it moved with the box's own bounce
        when a fast flick ran past the top, and the canvas showed between the band and the header. On a phone there is
        no band: the window scrolls, and the app bar sticks to it. */}
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col md:min-h-0",
            // The same as the left padding, so a page is as far from either edge. A folded panel's tab lies over the
            // page at the edge and takes no room, so the page stays centred.
            "[--main-pr:1rem] md:[--main-pr:1.5rem]",
          )}
        >
          <SectionNavProvider
            value={{
              nav: sectionNav,
              slot: sectionSlot,
              titleSlot,
              reportOwn: setPageOwn,
            }}
          >
            <header
              data-guide-edge="top"
              className="sticky top-0 z-20 flex h-app-bar shrink-0 items-center gap-3 border-b border-transparent bg-background px-4 pt-[env(safe-area-inset-top)] md:hidden print:hidden"
            >
              {/* One slim row: where you are, and the year. The way between sections is the tab bar at the foot. */}
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <p className="min-w-0 truncate text-base font-semibold">
                  {section ?? "D-sektionen"}
                </p>
                {/* A page's Mina/Alla, as a small picker beside the title (page-shell.tsx). */}
                <div ref={setTitleSlot} className="flex shrink-0 empty:hidden" />
              </div>
              {fiscal && <FiscalYearPicker fiscal={fiscal} />}
            </header>

            {sectionNav && (
              <SectionBand
                section={sectionNav}
                own={pageOwn ?? sectionNav.root}
                slotRef={setSectionSlot}
              />
            )}

            <div
              data-main-scroll
              className="relative flex min-w-0 flex-1 flex-col md:min-h-0 md:overflow-y-auto md:overflow-x-hidden md:overscroll-contain print:overflow-visible"
            >
              <main
                id="main"
                tabIndex={-1}
                className={cn(
                  "w-full flex-1 pl-4 pt-6 md:pl-6",
                  // Room for the phone's tab bar (home indicator included) and a breath.
                  "pb-[calc(var(--tab-bar)+2rem)] md:pb-20",
                  "pr-(--main-pr)",
                  // `--sticky-top`: how much is pinned over the page, for a page's own sticky parts (a table head).
                  // On a phone the app bar. From md the section band stands above the scrolling box, so nothing is.
                  "[--sticky-top:calc(3rem+1px+env(safe-area-inset-top))] md:[--sticky-top:0px]",
                )}
              >
                <FiscalYearProvider value={fiscal?.selected ?? null}>{children}</FiscalYearProvider>
              </main>
            </div>
          </SectionNavProvider>
        </div>

        <ReceiptPanelColumn />
      </div>

      <TabBar
        items={tabItems}
        moreActive={moreActive}
        moreWaiting={moreWaiting}
        menuOpen={menuShown}
        onMore={() => setMenuOpen(!menuOpen)}
        onNavigate={closeNav}
      />
    </div>
  );
}
