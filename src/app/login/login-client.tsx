"use client";

import { signIn } from "next-auth/react";
import { useTranslations } from "next-intl";
import type { DevUser } from "./dev-users";
import { PlainButton } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { IconLock } from "@/components/ui/icons";

/**
 * The patches of light behind the card: where each sits, its colour, and which drift path it runs (globals.css,
 * login-drift-*) at what length. Spread so that between them they cover most of the page, pink and purple mixed, and
 * each path long enough that the bare canvas shows only now and then. Literal classes: Tailwind reads source as text.
 */
const GLOW: { className: string; path: string; seconds: number; reverse?: boolean }[] = [
  {
    className: "-top-1/4 -left-1/6 size-[44rem] bg-action-from/23 dark:bg-action-from/13",
    path: "login-drift-a",
    seconds: 24,
  },
  {
    className: "-top-1/5 -right-1/8 size-[38rem] bg-purple/16 dark:bg-purple/16",
    path: "login-drift-b",
    seconds: 30,
  },
  {
    className: "-right-1/6 -bottom-1/4 size-[42rem] bg-action-to/20 dark:bg-action-to/10",
    path: "login-drift-c",
    seconds: 27,
    reverse: true,
  },
  {
    className: "-bottom-1/5 -left-1/8 size-[36rem] bg-purple/13 dark:bg-purple/13",
    path: "login-drift-c",
    seconds: 33,
  },
  {
    className: "top-1/3 left-1/4 size-[30rem] bg-action-to/13 dark:bg-action-to/8",
    path: "login-drift-b",
    seconds: 21,
    reverse: true,
  },
  {
    className: "top-1/4 right-1/4 size-[28rem] bg-purple/10 dark:bg-purple/10",
    path: "login-drift-a",
    seconds: 36,
    reverse: true,
  },
  {
    className: "bottom-0 left-1/2 size-[32rem] bg-action-from/16 dark:bg-action-from/10",
    path: "login-drift-a",
    seconds: 29,
  },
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
    // The canvas with the brand's light behind the card: blurred patches of the action pink and the guild's purple,
    // drifting out of step (GLOW below the imports, login-drift-* in globals.css). `isolate` keeps the patches under the card without z-index games.
    <div className="relative isolate flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-12">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        {GLOW.map((g, i) => (
          <div
            key={i}
            className={cn(
              "absolute max-w-none rounded-full blur-[150px] will-change-transform",
              g.className,
            )}
            style={{
              animation: `${g.path} ${g.seconds}s ease-in-out infinite ${g.reverse ? "reverse" : "normal"}`,
            }}
          />
        ))}
      </div>

      {/* Frosted rather than solid: a white slab with a crisp edge on the coloured light was hard on the eyes. Some of
          the light comes through, and a pale rim instead of the card's shadow. */}
      <div className="w-full max-w-sm rounded-panel border border-white/60 bg-background/60 px-8 py-10 text-center shadow-[0_8px_40px_-12px_rgb(0_0_0/0.12)] backdrop-blur-2xl dark:border-white/10 dark:bg-background/50">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/symbol_rosa.svg" alt="D-sektionen" className="mx-auto mb-6 h-16 w-auto" />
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

        {/* The page's one step, so the primary button's look: a white pill with its icon in a pink disc (globals.css). */}
        <PlainButton
          onClick={() => signIn("authentik", { callbackUrl })}
          className="action-pill mt-8 flex h-12 w-full items-center justify-center gap-2 rounded-full border text-sm font-medium active:scale-[0.98]"
        >
          <IconLock className="size-4" />
          {t("loginPrompt")}
        </PlainButton>
      </div>

      {devUsers.length > 0 && (
        // Local only, under the card and apart from it: a test tool, not part of the page.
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
