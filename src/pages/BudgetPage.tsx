"use client";

import { addMonths, isSameMonth, startOfMonth, subMonths } from "date-fns";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { FilterBar } from "@/components/FilterBar";
import { Button } from "@/components/ui/button";
import { AddBudgetModal } from "@/features/budget/AddBudgetModal";
import { AvailableToBudgetPopover } from "@/features/budget/AvailableToBudgetPopover";
import { BudgetTable } from "@/features/budget/BudgetTable";
import { budgetFilters } from "@/features/budget/budgetFilters";
import { emptyFilterState } from "@/lib/filters";
import { containerClass, surfaceClass } from "@/lib/layout";
import { cn } from "@/lib/utils";
import { PageLayout } from "@/PageLayout";
import { formatMonth } from "@/utils/formatting";
import { useLedger } from "@/utils/useLedger";

export default function BudgetPage() {
  const { ledger } = useLedger();
  const [currentMonth, setCurrentMonth] = useState(startOfMonth(new Date()));
  const [filters, setFilters] = useState(emptyFilterState);
  const navigate = useNavigate();

  useEffect(() => {
    if (!ledger) {
      navigate("/");
      return;
    }
  }, [navigate, ledger]);

  if (!ledger) {
    return null;
  }

  return (
    <PageLayout>
      <div className="flex flex-col h-full">
        {/* Fixed header - Month navigation and budget summary */}
        <div className={cn(containerClass, "flex justify-between items-center py-4 shrink-0")}>
          <div className="flex justify-around items-center gap-2">
            <Button
              size="icon"
              variant="secondary"
              onClick={() => setCurrentMonth(startOfMonth(subMonths(currentMonth, 1)))}
            >
              <ChevronLeft />
            </Button>
            <div>{formatMonth(currentMonth)}</div>
            <Button
              size="icon"
              variant="secondary"
              onClick={() => setCurrentMonth(startOfMonth(addMonths(currentMonth, 1)))}
            >
              <ChevronRight />
            </Button>
            {!isSameMonth(new Date(), currentMonth) && (
              <Button
                onClick={() => setCurrentMonth(startOfMonth(new Date()))}
                size="icon"
                variant="secondary"
              >
                <Calendar />
              </Button>
            )}
          </div>
          <AvailableToBudgetPopover currentMonth={currentMonth} ledger={ledger} />
        </div>

        {/* Fixed header - Filters and actions */}
        <div className={cn(containerClass, "flex justify-between items-center pb-4 shrink-0")}>
          <FilterBar
            spec={budgetFilters(ledger, currentMonth)}
            state={filters}
            onChange={setFilters}
            placeholder="Filter envelopes..."
          />
          <AddBudgetModal />
        </div>

        {/* Table container */}
        <div className={cn(containerClass, "flex-1 min-h-0 pb-6")}>
          <div className={cn(surfaceClass, "h-full overflow-hidden")}>
            <BudgetTable currentMonth={currentMonth} ledger={ledger} filters={filters} />
          </div>
        </div>
      </div>
    </PageLayout>
  );
}
