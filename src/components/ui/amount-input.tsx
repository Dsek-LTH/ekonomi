"use client";

// Accepts a full stop (a device-locale decimal pad). On blur the value is written out in full,
// "1000" → "1 000,00" (sekToInput), and that text is what the field holds from then on, so it reads
// the same idle and focused. No sign key: a phone's number pad has no minus.
// Takes a sum too ("200+300", "1250*0,25"), worked out on blur or Enter. A bad sum stays as typed, in red.
// Not type="number": it drops a lone "-", refuses "1 234,50" and blanks half-typed input.
import { isAmountInput, isSum, isSumInput, settleAmount } from "@/lib/domain/money";
import { Input, SuffixedInput, type ControlSize, type FieldWidth } from "@/components/ui/field";
import { cn } from "@/lib/ui/utils";

export function amountFieldProps({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return {
    value,
    inputMode: "decimal" as const,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = e.target.value;
      if (isAmountInput(v) || (isSum(v) && isSumInput(v))) onChange(v);
    },
    // On blur, not per keystroke: rewriting the separator moves the caret.
    onBlur: () => {
      const shown = settleAmount(value) ?? value;
      if (shown !== value) onChange(shown);
    },
    // Enter works a sum out in place instead of submitting the form with it half read.
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter" || !isSum(value)) return;
      e.preventDefault();
      const settled = settleAmount(value);
      if (settled !== null) onChange(settled);
    },
    "aria-invalid": isSum(value) && settleAmount(value) === null ? true : undefined,
  };
}

/** Holds "1 234,50" once left, the same text idle or focused. Can carry its unit inside the box. */
export function AmountInput({
  value,
  onChange,
  suffix,
  size = "md",
  width = "sm",
  className,
  inputClassName,
  onFocus,
  onBlur,
  onKeyDown,
  ...props
}: {
  value: string;
  onChange: (value: string) => void;
  suffix?: React.ReactNode;
  size?: ControlSize;
  /** An amount's own width by default (FIELD_WIDTH in components/ui/field.tsx). */
  width?: FieldWidth;
  className?: string;
  inputClassName?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "size" | "width">) {
  const field = amountFieldProps({ value, onChange });

  const shared = {
    ...props,
    ...field,
    onFocus,
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
      field.onBlur();
      onBlur?.(e);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      field.onKeyDown(e);
      if (!e.defaultPrevented) onKeyDown?.(e);
    },
    "aria-invalid": field["aria-invalid"] ?? props["aria-invalid"],
    size,
    width,
  };

  if (suffix != null) {
    return (
      <SuffixedInput
        {...shared}
        className={className}
        inputClassName={cn("tabular-nums", inputClassName)}
        suffix={
          <span aria-hidden className="shrink-0 text-xs text-muted">
            {suffix}
          </span>
        }
      />
    );
  }
  return <Input {...shared} className={cn("tabular-nums", className, inputClassName)} />;
}
