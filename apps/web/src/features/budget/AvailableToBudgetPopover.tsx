import { subMonths } from "date-fns";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { Ledger } from "@/models/Ledger";
import { formatCurrency } from "@/utils/formatting";

interface AvailableToBudgetPopoverProps {
  currentMonth: Date;
  ledger: Ledger;
}

export const AvailableToBudgetPopover = observer(function AvailableToBudgetPopover({
  currentMonth,
  ledger,
}: AvailableToBudgetPopoverProps) {
  const [open, setOpen] = useState(false);

  const inflowBudget = ledger.getInflowBudget()!;
  const lastMonthAvailable = ledger.budgetAvailableForMonth(
    inflowBudget,
    subMonths(currentMonth, 1)
  );
  const inflow = ledger.budgetActivityForMonth(inflowBudget, currentMonth);
  const assignedThisMonth = ledger.assignedForMonth(currentMonth);
  const futureInflow = ledger.inflowAfterMonth(currentMonth);
  const futureAssigned = ledger.assignedAfterMonth(currentMonth);
  const futureNet = futureInflow - futureAssigned;

  const availableToBudget = ledger.availableToBudget(currentMonth);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="-mx-2 -my-1 flex cursor-pointer flex-col gap-0.5 rounded-lg px-2 py-1 text-left hover:bg-subtle"
        >
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Available to budget
          </span>
          <div
            className={cn(
              "text-lg font-semibold amount tabular-nums",
              availableToBudget < 0 && "text-negative-ink",
              availableToBudget > 0 && "text-positive-ink"
            )}
          >
            {formatCurrency(availableToBudget)}
          </div>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <div className="p-3 space-y-2 text-sm">
          <div className="flex justify-between items-center">
            <span className="text-ink-muted">Rollover from last month</span>
            <span className="amount tabular-nums text-positive-ink">
              +{formatCurrency(lastMonthAvailable)}
            </span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-ink-muted">Inflow this month</span>
            <span className="amount tabular-nums text-positive-ink">+{formatCurrency(inflow)}</span>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-ink-muted">Assigned this month</span>
            <span className="amount tabular-nums">-{formatCurrency(assignedThisMonth)}</span>
          </div>
          {futureNet !== 0 && (
            <div className="flex justify-between items-center">
              <span className="text-ink-muted">Assigned in the future</span>
              <span className={`amount tabular-nums ${futureNet >= 0 ? "text-positive-ink" : ""}`}>
                {futureNet >= 0 ? "+" : ""}
                {formatCurrency(futureNet)}
              </span>
            </div>
          )}
          <div className="border-t pt-2 flex justify-between items-center font-medium">
            <span>Available</span>
            <span className="amount tabular-nums">{formatCurrency(availableToBudget)}</span>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
});
