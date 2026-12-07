import { twJoin } from "tailwind-merge";
import { Currency } from "@/components/Currency";
import type { BalanceAssertion } from "@/models/BalanceAssertion";
import { formatDate } from "@/utils/formatting";

interface BalanceAssertionRowProps {
  transaction: BalanceAssertion;
}

const rowClasses = "hover:bg-subtle border-b border-line bg-positive-soft text-positive-ink italic";
const cellBase = "py-2 px-3 pr-2 text-sm";

export const BalanceAssertionRow = ({ transaction }: BalanceAssertionRowProps) => {
  return (
    <tr
      className={rowClasses}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <td className="p-1 pl-8 align-middle">
        <input type="checkbox" disabled />
      </td>
      <td className={twJoin("tabular-nums", cellBase)}>{formatDate(transaction.date)}</td>
      {/* Span the remaining columns with the balance message */}
      <td colSpan={5} className={cellBase}>
        Account balance was <Currency className="font-bold" amount={transaction.balance} />
      </td>
      <td />
    </tr>
  );
};
