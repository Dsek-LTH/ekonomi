import { formatSEK } from "@/lib/ui/format";
import { cn } from "@/lib/ui/utils";

// One figure, one size: "1 247,50 kr". Values arrive in kronor (lib/domain/money.ts converts from öre).

const SIZES = {
  sm: "text-sm",
  md: "text-base",
} as const;

export function Amount({
  value,
  size = "sm",
  /** Colours a negative figure `success`: a negative belopp on an utlägg is a return (lib/domain/matching.ts). Other figures colour via className. */
  signed = false,
  className,
}: {
  value: number;
  size?: keyof typeof SIZES;
  signed?: boolean;
  className?: string;
}) {
  const negative = value < 0;

  return (
    <span
      className={cn(
        "tabular-nums whitespace-nowrap font-medium",
        SIZES[size],
        signed && negative && "text-success",
        className,
      )}
    >
      {formatSEK(value)}
    </span>
  );
}
