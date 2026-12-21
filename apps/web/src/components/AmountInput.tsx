import * as React from "react";
import { evaluateAmount } from "@/lib/amountExpression";
import { cn } from "@/lib/utils";
import { formatCurrencyInput } from "@/utils/formatting";
import { useFieldClass } from "./fields";

interface AmountInputProps
  extends Omit<React.ComponentProps<"input">, "value" | "onChange" | "ref"> {
  /** Cents; null and 0 show an empty field */
  value: number | null;
  /** On Tab, Enter or blur after a change: the evaluated cents, or null when emptied */
  onCommit: (cents: number | null) => void;
}

/** An amount field that accepts arithmetic (`12,50+3`); invalid text reverts */
export const AmountInput = React.forwardRef<HTMLInputElement, AmountInputProps>(
  function AmountInput({ value, onCommit, className, onKeyDown, ...props }, ref) {
    const display = value ? formatCurrencyInput(value) : "";
    // Typed text, null while showing `display`. Mirrored in a ref, so Enter, then blur, see updates.
    const [text, setTextState] = React.useState<string | null>(null);
    const textRef = React.useRef<string | null>(null);
    const setText = (next: string | null) => {
      textRef.current = next;
      setTextState(next);
    };

    const commit = () => {
      const typed = textRef.current;
      if (typed === null || typed === display) return setText(null);
      if (!typed.trim()) onCommit(null);
      else {
        const cents = evaluateAmount(typed);
        if (cents !== null) onCommit(cents);
      }
      setText(null);
    };

    const fieldClass = useFieldClass();

    return (
      <input
        ref={ref}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        className={cn(fieldClass, "text-right amount tabular-nums", className)}
        value={text ?? display}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape" && textRef.current !== null && textRef.current !== display) {
            // Changed: Escape reverts the field instead of cancelling the form
            e.preventDefault();
            e.stopPropagation();
            setText(null);
            return;
          }
          onKeyDown?.(e);
        }}
        {...props}
      />
    );
  }
);

/**
 * Props for an Out and an In field showing one signed amount: Out holds negative amounts,
 * In positive ones. A negative result moves to the other field; emptying the field that
 * holds the amount sets it to zero.
 */
export function outInFields(amount: number, setAmount: (cents: number) => void) {
  return {
    out: {
      value: amount < 0 ? -amount : null,
      onCommit: (cents: number | null) => {
        if (cents !== null) setAmount(-cents);
        else if (amount < 0) setAmount(0);
      },
    },
    in: {
      value: amount > 0 ? amount : null,
      onCommit: (cents: number | null) => {
        if (cents !== null) setAmount(cents);
        else if (amount > 0) setAmount(0);
      },
    },
  };
}
