import { format, isSameMonth } from "date-fns";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import { AmountCell } from "@/components/Table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Budget } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";
import { formatCurrency } from "@/utils/formatting";

interface ActivityPopoverProps {
  budget: Budget;
  currentMonth: Date;
  ledger: Ledger;
}

export const ActivityPopover = observer(function ActivityPopover({
  budget,
  currentMonth,
  ledger,
}: ActivityPopoverProps) {
  const [open, setOpen] = useState(false);
  const activityAmount = ledger.budgetActivityForMonth(budget, currentMonth);

  const items = open
    ? [...ledger.budgetEffects()]
        .filter((effect) => effect.budget === budget && isSameMonth(effect.date, currentMonth))
        .sort((a, b) => a.date.getTime() - b.date.getTime())
    : [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="py-2 px-3 pr-2 text-sm w-full text-left"
          onClick={(e) => e.stopPropagation()}
        >
          <AmountCell amount={activityAmount} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-96 p-0"
        align="end"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No activity this month.</p>
        ) : (
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-popover border-b">
                <tr className="text-muted-foreground">
                  <th className="text-left font-medium px-3 py-2">Date</th>
                  <th className="text-left font-medium px-3 py-2">Payee</th>
                  <th className="text-left font-medium px-3 py-2">Notes</th>
                  <th className="text-right font-medium px-3 py-2">Amount</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, i) => (
                  <tr key={i} className="border-b last:border-b-0">
                    <td className="px-3 py-1.5 tabular-nums whitespace-nowrap">
                      {format(item.date, "dd.MM.")}
                    </td>
                    <td className="px-3 py-1.5 truncate max-w-[120px]">{item.label}</td>
                    <td className="px-3 py-1.5 truncate max-w-[100px] text-muted-foreground">
                      {item.note}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(item.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
});
