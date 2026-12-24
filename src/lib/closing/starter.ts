// What the very first bokslut in the app starts from. Every later year copies the one before it, so these are only
// a first draft: change a guide on the page, not here.
import type { ClosingArea } from "@/lib/domain/types";

export const STARTER_GUIDES: Record<ClosingArea, string> = {
  EXPENSES:
    "Utlägg med inköpsdatum under året ska vara attesterade, konterade och skickade till Fortnox. Utkast räknas inte, eftersom de inte är inlämnade.",
  CARDS:
    "Varje rad på sektionens kort under året ska ha ett utlägg, även pengar som kommit tillbaka. Bankhändelser visar vilka som saknas och vems kort de gjordes på.",
  SUPPLIER_INVOICES:
    "Fakturor med fakturadatum under året ska vara attesterade, konterade och skickade till Fortnox. Töm också Inkorgen, så att ingen faktura för året ligger kvar där.",
  INCOME: "Varje dag med intäkter under året ska vara konterad och bokförd under Intäkter.",
  BOARD:
    "Fakturera varje ledamot under Styrelseborder, Notor, när styrelsen har loggat sina sista uttag. Bokför och skicka dem sedan i Fortnox.",
  STOCK:
    "Räkna varje lager så nära årsskiftet som möjligt. Bokför sedan lagret till och med årets sista dag under fliken Bokföring, så att skillnaden från inventeringen kommer med.",
  RECONCILIATION:
    "Synka huvudboken när det sista är bokfört. Gör avstämningen i Fortnox och markera sedan kontot under Avstämningar. Skriv i kontots anteckning hur det stäms av, så slipper nästa skattmästare leta.",
  REVIEW:
    "Gå igenom årets verifikationer innan revisorerna får dem. Börja med de som saknar underlag och de som är flaggade. Revisorerna godkänner sedan, ställer frågor eller gör anmärkningar.",
};

export const STARTER_TODOS: readonly { title: string; guide: string }[] = [
  {
    title: "Påminn om utlägg före årsskiftet",
    guide:
      "Skicka en påminnelse till alla som har utkast eller kortköp utan utlägg, så att det kommer in på rätt år. Påminnelser skickas från listan över utlägg och från Bankhändelser.",
  },
  {
    title: "Periodiseringar",
    guide:
      "Gå igenom kostnader och intäkter som hör till ett annat år än det de bokfördes på: förutbetalda kostnader, upplupna kostnader och förutbetalda intäkter. Bokför dem i Fortnox per årets sista dag och vänd dem i början av nästa år.",
  },
  {
    title: "Avskrivningar på inventarier",
    guide: "Bokför årets avskrivningar på sektionens inventarier per årets sista dag.",
  },
  {
    title: "Lämna över materialet till revisorerna",
    guide:
      "Se till att revisorerna har rollen Revisor i appen, och skicka resultat- och balansräkningen från Utfall och rapporter.",
  },
  {
    title: "Svara på revisorernas frågor",
    guide:
      "Frågorna står på varje verifikation. Svara i tråden där, så att svaret finns kvar bredvid det den gäller.",
  },
  {
    title: "Skriv den ekonomiska berättelsen",
    guide:
      "Den ekonomiska delen av verksamhetsberättelsen: resultatet mot budget, de största avvikelserna och vad de beror på.",
  },
  {
    title: "Revisionsberättelse och ansvarsfrihet",
    guide:
      "Revisorerna skriver revisionsberättelsen, och mötet beslutar om ansvarsfrihet. Spara båda.",
  },
];
