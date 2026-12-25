"use client";

import { useState } from "react";
import { IconLink } from "../ui/icons";
import { cn } from "@/lib/ui/utils";

export function IconFortnox({ className }: { className?: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <IconLink className={cn(className, "shrink-0 text-muted")} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/fortnox.svg" alt="" className={className} onError={() => setMissing(true)} />
  );
}

export function FortnoxMark() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-control">
      <IconFortnox className="size-6" />
    </span>
  );
}
