import { twMerge } from "tailwind-merge";
import { formatCurrency } from "@/utils/formatting";
import type { Amount } from "@/utils/types";

/**
 * Every amount in the app: tabular figures so digits line up in columns and don't jitter while
 * values change, and blurred while amounts are hidden (app/hideAmounts.ts). Use the class directly
 * when the amount is baked into a larger string; use <Currency> when rendering a single value.
 */
export const currencyClass = "amount tabular-nums";

interface CurrencyProps extends React.ComponentProps<"span"> {
  amount: Amount;
}

export function Currency({ amount, className, ...props }: CurrencyProps) {
  return (
    <span className={twMerge(currencyClass, className)} {...props}>
      {formatCurrency(amount)}
    </span>
  );
}
