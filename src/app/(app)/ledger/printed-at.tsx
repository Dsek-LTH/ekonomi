"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import { useFormat } from "@/lib/ui/use-format";

/** "Utskriven" with the time of the printing, taken as the browser starts to print rather than when the page was drawn. */
export function PrintedAt() {
  const t = useTranslations("ledger");
  const { dateTime } = useFormat();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    // Written out at once: the browser takes the page as it is when this returns.
    const onPrint = () => flushSync(() => setNow(new Date()));
    window.addEventListener("beforeprint", onPrint);
    return () => window.removeEventListener("beforeprint", onPrint);
  }, []);
  return t("printedAt", { time: dateTime(now.toISOString()) });
}
