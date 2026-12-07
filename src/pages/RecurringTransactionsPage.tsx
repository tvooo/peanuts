import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { RRule } from "rrule";
import { Currency } from "@/components/Currency";
import { Figure, PageHeader, PageToolbar, toolbarFieldClass } from "@/components/Page";
import { NativeSelect } from "@/components/ui/native-select";
import { RecurringTemplateModal } from "@/features/budget/RecurringTemplateModal";
import {
  type GroupBy,
  type RecurrenceFilter,
  RecurringTransactionsTable,
  type SortOrder,
} from "@/features/budget/RecurringTransactionsTable";
import { cn } from "@/lib/utils";
import type { Budget } from "@/models/Budget";
import { PageLayout } from "@/PageLayout";
import { useLedger } from "@/utils/useLedger";

export const RecurringTransactionsPage = observer(() => {
  const { ledger } = useLedger();
  const navigate = useNavigate();
  const [groupBy, setGroupBy] = useState<GroupBy>("recurrence");
  const [sortOrder, setSortOrder] = useState<SortOrder>("none");
  const [recurrenceFilter, setRecurrenceFilter] = useState<RecurrenceFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  useEffect(() => {
    if (!ledger) {
      navigate("/");
      return;
    }
  }, [ledger, navigate]);

  if (!ledger) {
    return null;
  }

  // Calculate monthly equivalent for each template
  const calculateMonthlyAmount = (template: any): number => {
    try {
      const rule = template.rrule;
      const freq = rule.options.freq;
      const interval = rule.options.interval || 1;

      switch (freq) {
        case RRule.DAILY:
          return template.amount * 30;
        case RRule.WEEKLY:
          return (template.amount * 4) / interval;
        case RRule.MONTHLY:
          return template.amount;
        case RRule.YEARLY:
          return template.amount / 12;
        default:
          return template.amount;
      }
    } catch (e) {
      console.error("Error calculating monthly amount:", e);
      return template.amount;
    }
  };

  // Calculate totals
  const monthlyTotal = Math.abs(
    ledger.recurringTemplates.reduce((sum, template) => {
      return sum + calculateMonthlyAmount(template);
    }, 0)
  );

  const yearlyTotal = monthlyTotal * 12;

  const toggleSort = () => {
    if (sortOrder === "none") {
      setSortOrder("desc");
    } else if (sortOrder === "desc") {
      setSortOrder("asc");
    } else {
      setSortOrder("none");
    }
  };

  // Get unique budgets for category filter
  const uniqueBudgets = Array.from(
    new Set(ledger.recurringTemplates.map((t) => t.budget).filter(Boolean))
  ) as Budget[];

  return (
    <PageLayout>
      <PageHeader title="Recurring" actions={<RecurringTemplateModal />}>
        <Figure label="Monthly average">
          <Currency amount={monthlyTotal} />
        </Figure>
        <Figure label="Yearly total">
          <Currency amount={yearlyTotal} />
        </Figure>
      </PageHeader>

      <PageToolbar>
        <div className="flex items-center gap-2 text-[13px] text-ink-muted">
          Group by
          <NativeSelect
            aria-label="Group by"
            className={cn(toolbarFieldClass, "w-auto")}
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as GroupBy)}
          >
            <option value="recurrence">Recurrence</option>
            <option value="category">Category</option>
            <option value="account">Bank account</option>
            <option value="flow">Inflow/Outflow</option>
          </NativeSelect>
        </div>
        <div className="flex items-center gap-2 text-[13px] text-ink-muted">
          Recurrence
          <NativeSelect
            aria-label="Recurrence"
            className={cn(toolbarFieldClass, "w-auto")}
            value={recurrenceFilter}
            onChange={(e) => setRecurrenceFilter(e.target.value as RecurrenceFilter)}
          >
            <option value="all">All</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="biweekly">Biweekly</option>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </NativeSelect>
        </div>
        <div className="flex items-center gap-2 text-[13px] text-ink-muted">
          Category
          <NativeSelect
            aria-label="Category"
            className={cn(toolbarFieldClass, "w-auto")}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All</option>
            {uniqueBudgets.map((budget) => (
              <option key={budget.id} value={budget.id}>
                {budget.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </PageToolbar>

      <div className="min-h-0 flex-1 overflow-auto">
        <RecurringTransactionsTable
          ledger={ledger}
          groupBy={groupBy}
          sortOrder={sortOrder}
          recurrenceFilter={recurrenceFilter}
          categoryFilter={categoryFilter}
          onSortChange={toggleSort}
        />
      </div>
    </PageLayout>
  );
});
