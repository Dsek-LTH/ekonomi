"use client";

// The buttons beside the title of an utlägg or a levfaktura: the next step, and the rest behind "Mer".
import { Fragment, type ReactNode } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { IconDots } from "@/components/ui/icons";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useProgressRouter } from "@/components/shell/route-progress";
import { cn } from "@/lib/ui/utils";

export type RecordAction = {
  key: string;
  label: string;
  icon?: ReactNode;
  /** A link (edit, book) rather than a button. */
  href?: string;
  onClick?: () => void;
  /** Set when it is disabled: why, on hover and for a screen reader. */
  disabledReason?: string;
  danger?: boolean;
};

export function RecordActionButtons({
  lead,
  menu,
  more,
  busy,
}: {
  /** The labelled button. Null puts every action in the menu. */
  lead: RecordAction | null;
  menu: RecordAction[];
  /** The menu's name. */
  more: string;
  busy: boolean;
}) {
  const router = useProgressRouter();
  const reason = (a: RecordAction) =>
    a.disabledReason && <span className="sr-only">{`. ${a.disabledReason}`}</span>;
  return (
    <>
      {lead &&
        (lead.disabledReason ? (
          // A disabled button takes no pointer events (ui/button.tsx), so the wrapper is hovered. Not a link: a link cannot be disabled.
          <Tooltip label={lead.disabledReason} align="start" className="flex-1 sm:flex-none">
            <Button disabled className="w-full">
              {lead.icon}
              {lead.label}
              {reason(lead)}
            </Button>
          </Tooltip>
        ) : lead.href ? (
          <ButtonLink href={lead.href} className="flex-1 sm:flex-none">
            {lead.icon}
            {lead.label}
          </ButtonLink>
        ) : (
          // The spinner goes on the lead only.
          <Button loading={busy} onClick={lead.onClick} className="flex-1 sm:flex-none">
            {lead.icon}
            {lead.label}
          </Button>
        ))}
      {menu.length > 0 && (
        <Menu
          label={more}
          variant="secondary"
          disabled={busy}
          iconOnly
          icon={<IconDots className="size-4" />}
          className={cn("shrink-0", !lead && "ml-auto")}
        >
          {menu.map((a, i) => (
            // Fragment, not a div: role="menu" expects its menuitems as children.
            <Fragment key={a.key}>
              {/* A rule only when there is something above to divide. */}
              {a.danger && i > 0 && <MenuSeparator />}
              <MenuItem
                disabled={busy || Boolean(a.disabledReason)}
                onClick={() => (a.href ? router.push(a.href) : a.onClick?.())}
                // Colour only: MenuItem sets a hover background and `cn` joins rather than merges.
                className={a.danger ? "text-danger" : undefined}
              >
                {a.icon}
                {a.label}
                {reason(a)}
              </MenuItem>
            </Fragment>
          ))}
        </Menu>
      )}
    </>
  );
}
