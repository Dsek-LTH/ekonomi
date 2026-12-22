"use client";

// Min profil. Left, who you are: a column that stays in view while the right scrolls, so the two never look lopsided.
// Right, short sections of about the same weight: your betyg as figures, what you answer for, where utlägg are paid
// out to, and which emails come. Theme and language are in the account menu in the header.

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { signOut } from "next-auth/react";
import { clearLocalDrafts } from "@/components/shell/use-local-draft";
import { useMutation } from "@/components/shell/use-mutation";
import { PageShell } from "@/components/page-shell";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { Button, ButtonLink, PlainButton } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { FortnoxMark } from "@/components/shell/fortnox-mark";
import { ScoreStrip } from "@/components/member-score";
import { UserAvatar } from "@/components/ui/avatar";
import { IconCheck, IconUpload } from "@/components/ui/icons";
import { NotificationSettings } from "./notification-settings";
import { AvatarDialog } from "./avatar-dialog";
import { useFormat } from "@/lib/ui/use-format";
import { cn } from "@/lib/ui/utils";
import type { Capability, FortnoxStatus, NotificationKind, Role } from "@/lib/domain/types";
import type { MemberScore } from "@/lib/domain/member-score";

export interface ProfileCard {
  id: string;
  last4: string;
  /** The result unit the card is spent for, or null where none is set. */
  unit: string | null;
  /** Purchases on it with no utlägg yet. */
  waiting: number;
}

export interface ProfileGrant {
  id: string;
  /** One of the two is set: a grant gives a role or a single capability. */
  role: Role | null;
  capability: Capability | null;
  /** ISO, or null for a grant with no end. */
  until: string | null;
  by: string | null;
}

/** The underlined muted link the page uses for its secondary actions (remove a picture, sign out of Fortnox). */
const QUIET_LINK =
  "font-medium text-muted underline decoration-faint underline-offset-2 hover:text-foreground hover:decoration-current disabled:opacity-40";

export function ProfileClient({
  userId,
  hasAvatar,
  name,
  email,
  roles,
  fortnox,
  score,
  units,
  cards,
  grants,
  clearing,
  account,
  notifications,
}: {
  userId: string;
  /** Decides "Byt bild" and "Ta bort". */
  hasAvatar: boolean;
  name: string;
  email: string;
  roles: Role[];
  /** Absent for everyone who doesn't book in Fortnox under their own login. */
  fortnox?: { session: FortnoxStatus["session"] | null };
  /** The member's own redovisningsbetyg, which only they and the treasury see. */
  score: MemberScore;
  /** The result units the member is resultatansvarig for, by name. */
  units: string[];
  cards: ProfileCard[];
  grants: ProfileGrant[];
  clearing: string;
  account: string;
  /** The emails this member can be sent, and whether each is on. */
  notifications: { kind: NotificationKind; enabled: boolean }[];
}) {
  const tNav = useTranslations("nav");

  return (
    <PageShell title={tNav("profile")} width="content">
      <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <IdentityColumn
          userId={userId}
          name={name}
          email={email}
          roles={roles}
          hasAvatar={hasAvatar}
          fortnox={fortnox}
        />
        <div className="min-w-0 space-y-4">
          <ScoreSection score={score} />
          <AssignmentSection roles={roles} units={units} cards={cards} grants={grants} />
          <PayoutSection clearing={clearing} account={account} />
          <div id="e-post" className="scroll-mt-20">
            <NotificationSettings initial={notifications} />
          </div>
        </div>
      </div>
    </PageShell>
  );
}

/**
 * Who you are, top to bottom: picture (and how to change it), name, mail address, roles, Fortnox for those who book
 * under their own login, and signing out. Held in view beside the sections from lg.
 */
function IdentityColumn({
  userId,
  name,
  email,
  roles,
  hasAvatar,
  fortnox,
}: {
  userId: string;
  name: string;
  email: string;
  roles: Role[];
  hasAvatar: boolean;
  fortnox?: { session: FortnoxStatus["session"] | null };
}) {
  const t = useTranslations("common");
  const tRole = useTranslations("common.role");
  const tProfile = useTranslations("profile");
  const { pending, mutate } = useMutation();
  const { dateTime } = useFormat();
  const picker = useRef<HTMLInputElement>(null);
  const [cropping, setCropping] = useState<File | null>(null);
  const session = fortnox?.session;

  const pick = () => picker.current?.click();
  const remove = () =>
    mutate("/api/profile/avatar", {
      key: "removeAvatar",
      method: "DELETE",
      success: tProfile("avatar.removed"),
      error: tProfile("avatar.removeFailed"),
    });

  return (
    <Card className="lg:sticky lg:top-[calc(var(--sticky-top,0px)+1rem)]">
      <div className="flex flex-col items-center px-inset py-6 text-center">
        <PlainButton
          onClick={pick}
          aria-label={hasAvatar ? tProfile("avatar.change") : tProfile("avatar.upload")}
          className="group relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <UserAvatar userId={userId} name={name} size="xl" />
          <span
            aria-hidden
            className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            <IconUpload className="size-6" />
          </span>
        </PlainButton>
        <input
          ref={picker}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared, so picking the same file again still fires a change.
            e.target.value = "";
            if (file) setCropping(file);
          }}
        />
        <div className="mt-2 flex flex-wrap justify-center gap-x-3 text-sm">
          <Button variant="link" type="button" onClick={pick}>
            {hasAvatar ? tProfile("avatar.change") : tProfile("avatar.upload")}
          </Button>
          {hasAvatar && (
            <PlainButton
              onClick={remove}
              disabled={pending === "removeAvatar"}
              className={QUIET_LINK}
            >
              {tProfile("avatar.remove")}
            </PlainButton>
          )}
        </div>

        <h2 className="mt-4 w-full break-words text-xl font-semibold">{name}</h2>
        <p className="w-full truncate text-sm text-muted" title={email}>
          {email}
        </p>
        <ul className="mt-3 flex flex-wrap justify-center gap-1.5">
          {(roles.length ? roles : (["ORDINARIE"] as Role[])).map((r) => (
            <li key={r} className="rounded-mark bg-surface px-2 py-0.5 text-xs font-medium">
              {tRole(r)}
            </li>
          ))}
        </ul>
      </div>

      {/* Whether this app may book in Fortnox under the member's own login, and the way in or out. */}
      {fortnox && (
        <div className="space-y-1.5 border-t border-border px-inset py-4 text-sm">
          <div className="flex items-center gap-2">
            <FortnoxMark className="size-4" />
            <span className="font-medium">Fortnox</span>
            <span
              aria-hidden
              className={cn("ml-auto size-2 rounded-full", session ? "bg-success" : "bg-faint")}
            />
          </div>
          <p className="text-muted" title={session ? undefined : tProfile("fortnoxRequired")}>
            {session
              ? session.fortnoxUserName
                ? tProfile("signedInAs", { name: session.fortnoxUserName })
                : tProfile("signedIn")
              : tProfile("notSignedIn")}
          </p>
          {session && (
            <p className="text-xs text-muted">
              {tProfile("validUntil", { time: dateTime(session.expiresAt) })}
            </p>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
            <ButtonLink
              variant="link"
              href={`/api/fortnox/connect?mode=user&returnTo=${encodeURIComponent("/profile")}`}
            >
              {session ? tProfile("signInAgain") : tProfile("signInFortnox")}
            </ButtonLink>
            {session && (
              <PlainButton
                // What signing out does, on the button rather than as a line under it.
                title={tProfile("signOutNote")}
                disabled={pending === "fortnoxLogout"}
                onClick={() =>
                  mutate("/api/fortnox/session", {
                    key: "fortnoxLogout",
                    method: "DELETE",
                    success: tProfile("fortnoxSignedOut"),
                    error: tProfile("fortnoxSignOutFailed"),
                  })
                }
                className={QUIET_LINK}
              >
                {tProfile("signOutFortnox")}
              </PlainButton>
            )}
          </div>
        </div>
      )}

      <div className="border-t border-border px-inset py-4">
        <Button
          variant="dangerOutline"
          size="sm"
          className="w-full justify-center"
          onClick={() => {
            // Unsaved kontering stays on this computer otherwise, and it may be shared.
            clearLocalDrafts();
            void signOut({ callbackUrl: "/login" });
          }}
        >
          {t("signOut")}
        </Button>
      </div>
      {cropping && <AvatarDialog file={cropping} onClose={() => setCropping(null)} />}
    </Card>
  );
}

/** The betyg as figures. How it is counted is behind the "?" beside the title: the lists are Topplista's. */
function ScoreSection({ score }: { score: MemberScore }) {
  const t = useTranslations("score");
  return (
    <Card id="betyg" className="scroll-mt-20">
      <div className="flex items-center gap-1.5 px-inset pt-4 pb-1">
        <h2 className="text-base font-semibold">{t("title")}</h2>
        <InfoHint label={t("howTitle")}>{t("how")}</InfoHint>
      </div>
      <CardBody>
        <ScoreStrip score={score} />
      </CardBody>
    </Card>
  );
}

/**
 * What the member answers for, as label and value rows: their roles, the units they are resultatansvarig for, the
 * section cards in their name and any time-limited access they have been given. A row with nothing to say is left out.
 */
function AssignmentSection({
  roles,
  units,
  cards,
  grants,
}: {
  roles: Role[];
  units: string[];
  cards: ProfileCard[];
  grants: ProfileGrant[];
}) {
  const t = useTranslations("profile.assignment");
  const tRole = useTranslations("common.role");
  const tCap = useTranslations("common.capability");
  const { date } = useFormat();

  const rows: { key: string; label: string; value: React.ReactNode }[] = [
    {
      key: "roles",
      label: t("roles"),
      value: (roles.length ? roles : (["ORDINARIE"] as Role[])).map((r) => tRole(r)).join(", "),
    },
  ];
  if (units.length > 0) rows.push({ key: "units", label: t("units"), value: units.join(", ") });
  if (cards.length > 0) {
    rows.push({
      key: "cards",
      label: t("cards", { count: cards.length }),
      value: (
        <ul className="space-y-0.5">
          {cards.map((c) => (
            <li key={c.id}>
              <span className="font-medium tabular-nums">{t("card", { last4: c.last4 })}</span>
              {c.unit && <span className="text-muted"> - {c.unit}</span>}
              {c.waiting > 0 && (
                <span className="text-warning"> - {t("cardWaiting", { count: c.waiting })}</span>
              )}
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (grants.length > 0) {
    rows.push({
      key: "grants",
      label: t("grants"),
      value: (
        <ul className="space-y-0.5">
          {grants.map((g) => (
            <li key={g.id}>
              <span className="font-medium">
                {g.role ? tRole(g.role) : g.capability ? tCap(g.capability) : ""}
              </span>
              <span className="text-muted">
                {" - "}
                {g.until ? t("until", { date: date(g.until) }) : t("noEnd")}
                {g.by && ` - ${t("by", { name: g.by })}`}
              </span>
            </li>
          ))}
        </ul>
      ),
    });
  }

  return (
    <Card>
      <CardHeader title={t("title")} />
      <dl className="mt-3 divide-y divide-divider border-t border-divider text-sm">
        {rows.map((r) => (
          <div key={r.key} className="grid gap-1 px-inset py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <dt className="text-muted">{r.label}</dt>
            <dd className="min-w-0">{r.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Where utlägg are paid out to: both fields and Spara on one row, wrapping under them only where there is no room. */
function PayoutSection({ clearing: c0, account: a0 }: { clearing: string; account: string }) {
  const tProfile = useTranslations("profile");
  const { pending, mutate } = useMutation();
  const [clearing, setClearing] = useState(c0);
  const [account, setAccount] = useState(a0);
  const dirty = clearing !== c0 || account !== a0;

  const save = () =>
    mutate("/api/profile", {
      key: "payout",
      method: "PATCH",
      body: { bankClearingNumber: clearing, bankAccountNumber: account },
      success: tProfile("saved"),
      error: tProfile("saveFailed"),
    });

  return (
    <Card id="utbetalning" className="scroll-mt-20">
      <CardHeader title={tProfile("payoutTitle")} />
      <CardBody>
        {/* Each field as wide as what goes in it: a clearing number is five digits, an account ten or so. */}
        <div className="flex flex-wrap items-end gap-3">
          {/* Named and autoComplete="off" (plus 1Password's opt-out) so password managers do not
              read this as a login form. No inputMode="numeric": the format has a hyphen and spaces. */}
          <Field label={tProfile("clearing")}>
            <Input
              width="sm"
              name="bank-clearing"
              autoComplete="off"
              data-1p-ignore
              value={clearing}
              placeholder={tProfile("clearingPlaceholder")}
              onChange={(e) => setClearing(e.target.value)}
            />
          </Field>
          <Field label={tProfile("account")}>
            <Input
              width="md"
              name="bank-account"
              autoComplete="off"
              data-1p-ignore
              value={account}
              placeholder={tProfile("accountPlaceholder")}
              onChange={(e) => setAccount(e.target.value)}
            />
          </Field>
          <Button onClick={save} loading={pending === "payout"} disabled={!dirty}>
            <IconCheck className="size-4" />
            {tProfile("save")}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
