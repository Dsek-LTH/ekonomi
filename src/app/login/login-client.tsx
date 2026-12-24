"use client";

import { signIn } from "next-auth/react";
import { useTranslations } from "next-intl";
import { BanknotePattern } from "./banknote-pattern";
import type { DevUser } from "./dev-users";
import { LogoCoin } from "./logo-coin";
import { PlainButton } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { IconLock } from "@/components/ui/icons";

/**
 * The patches of light behind the page, pink and purple mixed, spread so that between them they cover most of it. They
 * stand still on purpose: moving, their blur was the heaviest thing on the page. Literal classes: Tailwind reads source as text.
 */
const GLOW = [
  "-top-1/4 -left-1/6 size-[44rem] bg-action-from/23 dark:bg-action-from/13",
  "-top-1/5 -right-1/8 size-[38rem] bg-purple/16 dark:bg-purple/16",
  "-right-1/6 -bottom-1/4 size-[42rem] bg-action-to/20 dark:bg-action-to/10",
  "-bottom-1/5 -left-1/8 size-[36rem] bg-purple/13 dark:bg-purple/13",
  "top-1/3 left-1/4 size-[30rem] bg-action-to/13 dark:bg-action-to/8",
  "top-1/4 right-1/4 size-[28rem] bg-purple/10 dark:bg-purple/10",
  "bottom-0 left-1/2 size-[32rem] bg-action-from/16 dark:bg-action-from/10",
];

export function LoginClient({
  callbackUrl,
  error,
  devUsers,
}: {
  callbackUrl: string;
  error: "denied" | "unknownUser" | "failed" | null;
  devUsers: DevUser[];
}) {
  const t = useTranslations("login");
  const tDev = useTranslations("login.dev");
  const tRole = useTranslations("common.role");

  return (
    // The canvas with the brand's light behind the content: blurred patches of the action pink and the guild's purple
    // (GLOW below the imports). `isolate` keeps the patches under the content without z-index games.
    <div className="relative isolate flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-12">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        {GLOW.map((patch) => (
          <div key={patch} className={cn("absolute max-w-none rounded-full blur-[150px]", patch)} />
        ))}
      </div>

      <BanknotePattern microprint={t("microprint")} />

      <div className="w-full max-w-sm text-center">
        <LogoCoin />
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="mx-auto mt-2 max-w-xs text-[15px] text-muted">{t("description")}</p>

        {error && (
          <p
            role="alert"
            className="mx-auto mt-6 max-w-xs rounded-control bg-danger-soft px-3 py-2 text-sm text-danger"
          >
            {t(`errors.${error}`)}
          </p>
        )}

        {/* The page's one step, so the primary button's look: a white pill with a pink icon (globals.css). */}
        <PlainButton
          onClick={() => signIn("authentik", { callbackUrl })}
          className="action-pill mt-8 flex h-12 w-full items-center justify-center gap-2 rounded-full border text-sm font-medium active:scale-[0.98]"
        >
          <IconLock className="size-4" />
          {t("loginPrompt")}
        </PlainButton>
      </div>

      {devUsers.length > 0 && (
        // Local only, under the login and apart from it: a test tool, not part of the page.
        <div className="mt-6 w-full max-w-2xl rounded-panel border border-dashed border-border/70 bg-background/40 p-4 backdrop-blur-2xl">
          <p className="mb-3 text-xs font-medium text-muted">{tDev("heading")}</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {devUsers.map((u) => (
              <PlainButton
                key={u.studentId}
                onClick={() => signIn("dev", { studentId: u.studentId, callbackUrl })}
                className="flex min-w-0 flex-col items-start rounded-control border border-border-control/70 bg-background/70 px-3 py-1.5 text-left transition-colors hover:bg-background"
              >
                <span className="w-full truncate text-sm font-medium">{u.name}</span>
                <span className="w-full truncate text-xs text-muted">
                  {u.roles.map((r) => tRole(r)).join(", ")}
                </span>
              </PlainButton>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
