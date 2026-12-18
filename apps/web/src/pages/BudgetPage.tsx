import { addMonths, format, isSameMonth, startOfMonth, subMonths } from "date-fns";
import { CalendarCheck, ChevronLeft, ChevronRight, FolderPlus, Plus } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { type Command, useCommands } from "@/app/commands";
import { FilterBar } from "@/components/FilterBar";
import { PageHeader, PageToolbar } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { AvailableToBudgetPopover } from "@/features/budget/AvailableToBudgetPopover";
import { BudgetTable } from "@/features/budget/BudgetTable";
import { budgetFilters } from "@/features/budget/budgetFilters";
import { type NewBudget, NewBudgetDialog } from "@/features/budget/NewBudgetDialog";
import { emptyFilterState } from "@/lib/filters";
import { PageLayout } from "@/PageLayout";
import { formatMonth } from "@/utils/formatting";
import { useLedger } from "@/utils/useLedger";

/** The month in `?month=2026-11`; this month without one */
function monthFrom(param: string | null): Date {
  const match = param?.match(/^(\d{4})-(\d{2})$/);
  const month = match ? Number(match[2]) : 0;
  return match && month >= 1 && month <= 12
    ? new Date(Number(match[1]), month - 1, 1)
    : startOfMonth(new Date());
}

export default observer(function BudgetPage() {
  const { ledger } = useLedger();
  const [params, setParams] = useSearchParams();
  const param = params.get("month");
  const currentMonth = useMemo(() => monthFrom(param), [param]);
  const [filters, setFilters] = useState(emptyFilterState);
  const [creating, setCreating] = useState<NewBudget | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!ledger) navigate("/");
  }, [navigate, ledger]);

  const isThisMonth = isSameMonth(new Date(), currentMonth);
  const showMonth = (month: Date) =>
    setParams(isSameMonth(month, new Date()) ? {} : { month: format(month, "yyyy-MM") }, {
      replace: true,
    });
  const previous = () => showMonth(subMonths(currentMonth, 1));
  const next = () => showMonth(addMonths(currentMonth, 1));

  const commands: Command[] = [
    {
      id: "new-envelope",
      label: "New envelope",
      group: "create",
      icon: Plus,
      keys: ["n"],
      run: () => setCreating({ kind: "envelope" }),
    },
    {
      id: "new-group",
      label: "New group",
      group: "create",
      icon: FolderPlus,
      keys: ["shift+n"],
      run: () => setCreating({ kind: "group" }),
    },
    {
      id: "previous-month",
      label: "Previous month",
      group: "go",
      icon: ChevronLeft,
      keys: ["arrowleft"],
      run: previous,
    },
    {
      id: "next-month",
      label: "Next month",
      group: "go",
      icon: ChevronRight,
      keys: ["arrowright"],
      run: next,
    },
  ];
  if (!isThisMonth)
    commands.push({
      id: "this-month",
      label: "This month",
      group: "go",
      icon: CalendarCheck,
      keys: ["t"],
      run: () => showMonth(new Date()),
    });
  useCommands(ledger ? commands : []);

  if (!ledger) return null;

  return (
    <PageLayout>
      <PageHeader
        title={formatMonth(currentMonth)}
        badges={
          <div className="flex items-center gap-1">
            <Button size="icon-sm" variant="ghost" aria-label="Previous month" onClick={previous}>
              <ChevronLeft />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Next month" onClick={next}>
              <ChevronRight />
            </Button>
            {!isThisMonth && (
              <Button size="sm" onClick={() => showMonth(new Date())}>
                Today
              </Button>
            )}
          </div>
        }
        actions={
          <>
            <Button onClick={() => setCreating({ kind: "group" })}>
              <Plus />
              New group
            </Button>
            <Button onClick={() => setCreating({ kind: "envelope" })}>
              <Plus />
              New envelope
            </Button>
          </>
        }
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
        <BudgetTable
          currentMonth={currentMonth}
          ledger={ledger}
          filters={filters}
          onNew={setCreating}
        />
      </div>
      <NewBudgetDialog request={creating} onClose={() => setCreating(null)} />
    </PageLayout>
  );
});
