"use client";

import { addMonths, isSameMonth, startOfMonth, subMonths } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { FilterBar } from "@/components/FilterBar";
import { PageHeader, PageToolbar } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { AddBudgetModal } from "@/features/budget/AddBudgetModal";
import { AvailableToBudgetPopover } from "@/features/budget/AvailableToBudgetPopover";
import { BudgetTable } from "@/features/budget/BudgetTable";
import { budgetFilters } from "@/features/budget/budgetFilters";
import { emptyFilterState } from "@/lib/filters";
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
      <PageHeader
        title={formatMonth(currentMonth)}
        badges={
          <div className="flex items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Previous month"
              onClick={() => setCurrentMonth(startOfMonth(subMonths(currentMonth, 1)))}
            >
              <ChevronLeft />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Next month"
              onClick={() => setCurrentMonth(startOfMonth(addMonths(currentMonth, 1)))}
            >
              <ChevronRight />
            </Button>
            {!isSameMonth(new Date(), currentMonth) && (
              <Button size="sm" onClick={() => setCurrentMonth(startOfMonth(new Date()))}>
                Today
              </Button>
            )}
          </div>
        }
        actions={<AddBudgetModal />}
      >
        <AvailableToBudgetPopover currentMonth={currentMonth} ledger={ledger} />
      </PageHeader>

      <PageToolbar>
        <FilterBar
          spec={budgetFilters(ledger, currentMonth)}
          state={filters}
          onChange={setFilters}
          placeholder="Filter envelopes…"
        />
      </PageToolbar>

      <div className="min-h-0 flex-1">
        <BudgetTable currentMonth={currentMonth} ledger={ledger} filters={filters} />
      </div>
    </PageLayout>
  );
}
