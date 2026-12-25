"use client";

import { useTranslations } from "next-intl";
import { Button } from "./button";
import { IconX } from "./icons";

/** The round X that leaves a dialog or an inline add form without saving. */
export function CancelButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("common");
  return (
    <Button iconOnly={t("cancel")} variant="secondary" onClick={onClick}>
      <IconX className="size-4" />
    </Button>
  );
}
