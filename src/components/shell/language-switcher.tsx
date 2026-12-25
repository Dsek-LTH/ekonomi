"use client";

import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/ui/utils";
import { useProgressTransition } from "@/components/shell/route-progress";
import { FlagSE, FlagGB } from "@/components/ui/icons";
import { PlainButton } from "@/components/ui/button";

const LOCALES = [
  { value: "sv", label: "Svenska", Flag: FlagSE },
  { value: "en", label: "English", Flag: FlagGB },
] as const;

function writeLocaleCookie(next: string) {
  document.cookie = `NEXT_LOCALE=${next}; path=/; max-age=31536000; samesite=lax`;
}

export function LanguageSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useProgressTransition();

  const select = (next: string) => {
    if (next === locale) return;
    writeLocaleCookie(next);
    startTransition(() => router.refresh());
  };

  return (
    <div className={cn("flex gap-2.5", pending && "opacity-60")}>
      {LOCALES.map(({ value, label, Flag }) => (
        <PlainButton
          key={value}
          type="button"
          onClick={() => select(value)}
          aria-label={label}
          aria-pressed={locale === value}
          title={label}
          className={cn(
            "overflow-hidden flex size-9 items-center justify-center rounded-full control-fill text-muted transition-colors hover:text-foreground",
            locale === value ? "" : "border-border opacity-50 hover:opacity-100 focus:opacity-100",
          )}
        >
          <Flag className="size-[24px] rounded-full" />
        </PlainButton>
      ))}
    </div>
  );
}
