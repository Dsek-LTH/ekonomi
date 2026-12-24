# Navigation: where a state change lives

Every way of moving around the app answers exactly one question, sits in the
same place on every page and has its own URL parameter. A reader should be
able to guess where a control is before they look for it.

| Control       | Question                                                                                                              | Changes          | Where                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------------------- |
| Sidebar entry | Which area? One kind of thing.                                                                                        | path             | rail                         |
| Section tabs  | Which page in this area?                                                                                              | path             | band, top (phone: the menu)  |
| Scope switch  | Whose? Mina / Min resultatenhet / Alla                                                                                | `?scope=`        | band, right end              |
| Table tabs    | Which stage? Grouped by who acts next, ending in Alla.                                                                | `?tab=`          | top of the table             |
| Filters       | Narrow by attribute: search, date, type, unit.                                                                        | `?q=`, ...       | table toolbar                |
| View toggle   | The same data drawn differently (table or chart).                                                                     | `?view=`         | page toolbar, never the band |
| Page tabs     | Parts of one record (a bokslut year, a tillfälle). Pages that answer different questions are section pages instead.  | path or `?view=` | under the page's title       |

Rules:

- A sidebar area is one kind of thing. There is no cross-object inbox. What
  waits on you across objects is on Översikt.
- Stage is always a table tab. Never a separate page, never the scope switch,
  never a filter.
- The scope switch only ever says whose rows. Mina is what you submitted, Min
  resultatenhet is what your result units answer for (and so what you attest),
  Alla is the section. Switching scope keeps the stage you were on
  (`useScopeSwitch`).
- A section's own page draws no title, band or not. The band, the menu and the
  phone's app bar say where you are, and the heading is kept for screen
  readers. Only a nested page, behind a back arrow, has a title: its record's.
- A section of one page (Leverantörsfakturor) has a band only when the reader has
  a scope switch, which then stands where it does on every other page.
- A phone has no band. A section's pages are rows in the menu (Mer), under the
  section's name, and the app bar names the page you are on. A tab in the tab
  bar opens its section's first page and carries that page's count. What waits
  on the section's other pages puts the dot on Mer.
- A tab or scope that can never hold anything for the reader is hidden.
- A page opens on the scope the reader's work is on (Alla for bookkeeping, Min
  resultatenhet for an attester, otherwise Mina) and the stage that needs them
  there, or Alla when no stage does.
- All of it is in the URL, so a link or Back lands on the same view. A list cut
  in the browser keeps its tab there too (`useUrlTab`).
- A count, on a rail row or a table tab, always means "waiting on you".
- There are no one-at-a-time work surfaces. An item is worked on its own
  page, opened row by row from its list, and every action there goes back to
  the list: an utlägg from `/expenses/[id]`, a levfaktura from
  `/invoices/[id]`, a day of income from `/income/zettle/[id]` or
  `/income/swish/[id]`. What is the same for many items at once (konterar
  every day that needs nobody) is a button on the list's toolbar.
- The back arrow means up. Every nested page names its parent
  (`PageShell back`): kontering and fördelning go up to the levfaktura, the
  levfaktura to its list. A finished step goes up the same way. Both use
  `useGoUp` (`components/shell/route-history.tsx`): back in history when the
  parent is the entry right behind, otherwise in place of the page, so nothing
  spent is left for the browser's Back to land in. Up is never "where you came
  from": a record opened from Översikt goes up to its list, and the browser's
  own Back still returns to Översikt. Closing the settings overlay is not going
  up and returns to the page it opened over (`useCloseOverlay`). It goes back
  past every page opened inside the overlay at once, so closing a user opened
  from Användare leaves settings rather than landing on the list.
- A record keeps the sidebar lit on the area you came from
  (`carriedSection`), but a section's tabs stand only on pages beneath one of
  them. An utlägg opened from Bank keeps Utlägg's band with Bank lit. A
  levfaktura opened from Översikt has no band: it is not one of Översikt's
  pages.
- Leaving never loses work, so a working page does not ask before you go. A
  booking screen (utlägg booking, levfaktura kontering) keeps what is typed as
  a draft on the computer (`useLocalDraft`) and brings it back with a
  "Börja om" button. Only settings ask, from the overlay (docs/settings.md).
- A route that moves is not kept as a redirect. The old path simply goes.

## The tree

```
Översikt  /dashboard
  scope: Min resultatenhet | Sektionen (the personal view for members without a unit)
  "Väntar på dig": utlägg, levfakturor and card purchases together
Inkorg  /inbox  (triage and admins only) documents with no invoice yet, beneath Översikt.
  No tabs. Skapa faktura opens /invoices/new with the document on it.

Utlägg
  Utlägg  /expenses
    scope: Mina | Min resultatenhet | Alla
    tabs: Utkast | Att attestera | Att kontera | Att bokföra | Bokförda | Alla
      default: Mina -> Alla, Min resultatenhet -> Att attestera, Alla -> Att kontera
    /expenses/[id], /expenses/[id]/book
  Bankhändelser  /bank
    scope: Mina | Min resultatenhet | Alla

Leverantörsfakturor
  Fakturor  /invoices
    scope: Min resultatenhet | Alla
    tabs: Att attestera | Att kontera | Att skicka | I Fortnox | Alla
      default: Min resultatenhet -> Att attestera, Alla -> Att kontera
    /invoices/new             Ny leverantörsfaktura: documents from the Inkorg, the facts, then the fördelning or the person to fördela it
    /invoices/[id]            the record, one layout in every state
    /invoices/[id]/allocate   Fördela (the unit's split and attest)
    /invoices/[id]/book       Kontera, which only saves. Skicka till Fortnox is on the record.

Intäkter
  Zettle  /income/zettle
  Swish   /income/swish
    tabs: Att kontera | Att bokföra | Bokförda | Alla
      default: Att kontera for whoever books, Alla for a reader
    toolbar: Hämta från Zettle / Ladda upp Swish-fil, Kontera N klara dagar,
             Granska och bokför N dagar
    /income/zettle/[id], /income/swish/[id]   the day: Kontera, then
             Granska och bokför by somebody else (the two-person rule)

Bokföring
  Checklista  /closing
    The bokslut's tasks for the header's year. The parts done in the app are
    cards, with what the app counts as left as links to the list of just
    those (`AreaPart` in lib/closing/tasks.ts). Everything else is a todo
    list. Stages are set by hand on both, and the counts decide nothing.
    A year starts as a copy of the one before, so there is no template.
  Verifikationer  /closing/vouchers
  Avstämningar  /closing/accounts
    Tabs Ej avstämda, Ändrade, Avstämda, Alla. Ändrade are marked accounts
    whose balance is no longer the one they were marked at.
    The header's year is the bokslut's. Section tabs like every other area,
    with when the ledger was last synced at the band's end.

Budget & utfall
  Budget  /budget
    /budget/[id]  view: Detalj | Ram
    /budget/compare
  Utfall & rapporter  /ledger  view: Tabell | Diagram

Alkohollager
  Produkter  /stock/alcohol
  Tillfällen  /stock/alcohol/events
    /stock/alcohol/events/[id]  page tabs
  Bokföring  /stock/alcohol/bookkeeping   (bookkeepers)
    tabs: Att bokföra | Bokförda. Avstämning above. "Bokför t.o.m. [datum]".
  Historik  /stock/alcohol/history
  Statistik  /stock/alcohol/stats   (old /history?view=stats links redirect here)

Cafélager
  Produkter  /stock/cafe
  Flytta  /stock/cafe/move   (a phone in the storage room; anyone holding a place)
  Bokföring  /stock/cafe/bookkeeping   (bookkeepers, as for alcohol)
  Historik  /stock/cafe/history
  Statistik  /stock/cafe/stats

Styrelseborder
  Logga  /board   (board members, and the treasurer for anybody)
    "Att betala" opens the reader's own tab
  Notor  /board/invoices   (bookkeepers) one row per person
    /board/invoices/[memberId]  that person's tab (also read by that person)

Frågor & svar  /faq
Inställningar  (overlay, see settings.md)
```

Utlägg tabs by status, in the app's own words (kontera here, bokföra in
Fortnox): Utkast is `DRAFT` and `CHANGES_REQUESTED` (the submitter acts next),
Att attestera is `PENDING_APPROVAL`, Att kontera is `APPROVED`, Att bokföra is
`BOOKED`, Bokförda is `EXPORTED`.

Min resultatenhet + Att attestera is answered by the attest authority query
(`attestScopeWhere`), not by a unit filter, so the reader's own utlägg and
partly attested splits come out right.

## Not yet following the model

- The stock list's "per datum" picker still stands in the band where the scope
  switch goes. It is a filter on time, so it belongs with the räkenskapsår below.

## The redovisningsbetyg

A member's score from 0 to 100 for how well they do their part, as buyer and
as attester (lib/domain/member-score.ts).
A member sees their own on Översikt and in full on the profile. Översikt has a
second tab, Topplista (`/dashboard/leaderboard`), for everyone: the ten best
scores, with medals for the first three, and the reader's own number under
them when they are not on it. Their place is never shown, so nobody reads how
far down they are. The holders of MEMBER_SCORE_VIEW get a "Topp 10 | Alla"
toggle on that tab (`?view=all`, every member lowest first, with search), a
"Släpar efter" card on Översikt naming whoever has purchases waiting, and the
submitter's score beside their name on an utlägg. Every one of those opens the
same breakdown (`?id=`). Everyone else is sent only the top ten's names and
numbers. `/profile/members` redirects to the tab.
It reads a rolling year, not the räkenskapsår.

## The räkenskapsår

One of Fortnox's financial years, picked in the header (`AppHeader`), one level
above the scope switch. It is kept in a session cookie (`fiscal_year`), so it
stays put while somebody works and a new session opens on the year today falls
in. The server resolves it once per request (`getFiscalYear`), and every page
that cares asks for it there.

- It narrows every list with a date, on every tab, the work tabs included:
  picking 2025 is asking to see 2025. Utlägg by purchase date (the Granska
  queue too), Bankhändelser by transaction date ("Utan kort" too, which is only
  a tab while the year has one), Fakturor by the invoice's date or, without
  one, when it arrived, Intäkter (Zettle and Swish) by the day of the takings.
- The Inkorg is not narrowed. Its documents have no date until somebody reads
  one off them, and one uploaded while another year is picked must still be
  there to triage. The picker stays live on it all the same, since an invoice
  made from it is made in the picked year.
- Anything new is made in the picked year: an utlägg or milersättning, a
  verifikation, a levfaktura's date, an intäktsrapport, a Zettle or Swish
  fetch and a budget. A date outside it is refused on the form and by the
  route (`denyOutsideFiscalYear`), with a word to switch year in the header.
  A record already carrying a date from another year can still be saved, as
  long as the edit is not what sets it.
- Översikt's queue, your own latest utlägg and the unaccounted card purchases
  are in the year too, and so are the counts beside the nav's links, so a
  count never promises rows the list it leads to then hides.
- It is the year of Översikt's budget card, of the Budget list, of Utfall's
  report (which has no year field of its own any more) and of Bokslut
  (`/closing`, `/closing/vouchers`, `/closing/accounts`), which has no year in
  its path or list of years to pick from.
- On a page it does not narrow, the picker stands greyed out
  (`fiscalYearApplies`), so the header keeps its shape.
- No page has a year picker of its own, and nothing else uses the cookie.
