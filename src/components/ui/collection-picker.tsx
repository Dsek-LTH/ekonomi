"use client";

// Where a page's Mina/Alla goes. From md, and wherever the phone has no app bar title (settings), the switch in the
// page's header. On a phone a small picker beside the app bar's title: the full-width switch took a row of its own
// there, above the stage chips, for a choice made once.
import { createPortal } from "react-dom";
import { useProgressRouter } from "@/components/shell/route-progress";
import { usePhoneTitleSlot } from "@/components/shell/section-nav";
import { CollectionSwitch, type Collections } from "./collection-switch";
import { IconCheck, IconChevronDown } from "./icons";
import { Menu, MenuItem } from "./menu";

export function CollectionPlacement({
  hidden,
  className,
  ...collections
}: Collections & { hidden?: boolean; className?: string }) {
  const slot = usePhoneTitleSlot();
  if (!slot) {
    return (
      <div className={className} inert={hidden}>
        <CollectionSwitch {...collections} />
      </div>
    );
  }
  return hidden ? null : createPortal(<CollectionPicker {...collections} />, slot);
}

function CollectionPicker({ label, value, options, href, onChange }: Collections) {
  const router = useProgressRouter();
  const active = options.find((o) => o.value === value) ?? options[0];
  return (
    <Menu
      label={label}
      narrow
      align="start"
      trigger={
        <span className="flex items-center gap-1">
          {active?.label}
          <IconChevronDown className="size-3.5 text-muted" />
        </span>
      }
      triggerClassName="flex h-7 items-center rounded-full bg-surface px-2.5 text-sm font-medium text-foreground transition-colors active:bg-hover"
    >
      {options.map((o) => (
        <MenuItem
          key={o.value}
          onClick={() => (href ? router.push(href(o.value)) : onChange(o.value))}
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            {o.value === value && <IconCheck className="size-4" />}
          </span>
          {o.label}
          {o.count ? <span className="ml-auto tabular-nums text-muted">{o.count}</span> : null}
        </MenuItem>
      ))}
    </Menu>
  );
}
