import { isSameMonth, subMonths } from "date-fns";
import { Archive, CheckCircle2, Circle, Trash2 } from "lucide-react";
import { observer } from "mobx-react-lite";
import { Fragment, useEffect, useRef, useState } from "react";
import { twJoin } from "tailwind-merge";
import { Currency } from "@/components/Currency";
import { AmountCell, HeaderCell } from "@/components/Table";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { evaluateAmount } from "@/lib/amountExpression";
import { emptyFilterState, type FilterState, matchesFilters } from "@/lib/filters";
import type { Budget, BudgetCategory } from "@/models/Budget";
import type { Goal } from "@/models/Goal";
import type { Ledger } from "@/models/Ledger";
import { formatCurrencyInput } from "@/utils/formatting";
import { ActivityPopover } from "./ActivityPopover";
import { BudgetPanel } from "./BudgetPanel";
import { budgetFilters } from "./budgetFilters";
import { MoveMoneyPopover } from "./MoveMoneyPopover";

// Helper to stop event propagation (for cells that shouldn't trigger row selection)
const stopPropagation = {
  onClick: (e: React.MouseEvent) => e.stopPropagation(),
  onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation(),
};

// Component for editing assignment amount with text parsing
// Allows negative numbers for moving money back to "to be budgeted"
// Shows a popover with quick budget options (goal, last month, average)
function AssignmentInput({
  budget,
  ledger,
  currentMonth,
  onClose,
}: {
  budget: Budget;
  ledger: Ledger;
  currentMonth: Date;
  onClose: () => void;
}) {
  const current = ledger.assignmentFor(budget, currentMonth)?.amount ?? 0;
  const [value, setValue] = useState(() => formatCurrencyInput(current));
  const [popoverOpen, setPopoverOpen] = useState(true);
  // Set once the input is done, so a blur during unmount can't commit again (or after Escape)
  const closed = useRef(false);

  const commit = (amount: number) => ledger.setAssigned(budget, currentMonth, amount);

  const close = () => {
    closed.current = true;
    onClose();
  };

  const handleBlur = () => {
    if (closed.current) return;
    // Empty is zero; text that isn't an amount keeps the current one
    const parsed = evaluateAmount(value) ?? (value.trim() ? current : 0);
    commit(parsed);
    setValue(formatCurrencyInput(parsed));
    setPopoverOpen(false);
  };

  const handleQuickBudget = (amount: number) => {
    commit(amount);
    close();
  };

  // Quick budget options
  const goal = budget.goal;
  const goalAmount = goal?.type === "monthly_assignment" ? goal.targetAmount : null;

  const lastMonth = subMonths(currentMonth, 1);
  const assignedLastMonth = ledger.assignmentFor(budget, lastMonth)?.amount ?? 0;

  const pastAssignments = ledger.assignments.filter(
    (a) => a.budget === budget && a.date && !isSameMonth(a.date, currentMonth) && a.amount !== 0
  );
  const averageAssigned =
    pastAssignments.length > 0
      ? Math.round(pastAssignments.reduce((sum, a) => sum + a.amount, 0) / pastAssignments.length)
      : 0;

  const options: { label: string; amount: number }[] = [];
  if (goalAmount != null && goalAmount !== 0) options.push({ label: "Goal", amount: goalAmount });
  if (assignedLastMonth !== 0)
    options.push({ label: "Assigned last month", amount: assignedLastMonth });
  if (averageAssigned !== 0) options.push({ label: "Average assigned", amount: averageAssigned });

  return (
    <Popover open={popoverOpen && options.length > 0} onOpenChange={setPopoverOpen}>
      <PopoverAnchor asChild>
        <Input
          autoFocus
          type="text"
          className="font-mono tabular-nums text-right"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => setPopoverOpen(true)}
          onBlur={handleBlur}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleBlur();
              close();
            } else if (e.key === "Escape") {
              close();
            }
          }}
          placeholder="0,00"
        />
      </PopoverAnchor>
      <PopoverContent
        className="w-auto p-1"
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
      >
        <div className="flex flex-col">
          {options.map((option) => (
            <button
              key={option.label}
              type="button"
              className="flex items-center justify-between gap-4 rounded px-3 py-1.5 text-sm hover:bg-accent text-left"
              onClick={() => handleQuickBudget(option.amount)}
            >
              <span className="text-muted-foreground">{option.label}</span>
              <Currency className="font-medium" amount={option.amount} />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// Small indicator showing goal progress state
function GoalIndicator({
  goal,
  month,
  className,
}: {
  goal: Goal;
  month: Date;
  className?: string;
}) {
  const { percentage, isComplete } = goal.progressForMonth(month);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={className}>
          {isComplete ? (
            <CheckCircle2 size={14} className="text-green-500" />
          ) : (
            <Circle size={14} className="text-amber-500" />
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <p className="text-xs">
          {goal.type === "monthly_assignment" ? "Monthly: " : "Savings: "}
          {Math.round(percentage)}% of <Currency amount={goal.targetAmount} />
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

// Editable category group header with inline rename and delete
const CategoryHeader = observer(function CategoryHeader({
  category,
  ledger,
}: {
  category: BudgetCategory;
  ledger: Ledger;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(category.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== category.name) {
      category.setName(trimmed);
    } else {
      setName(category.name);
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="text-sm font-bold bg-transparent outline-none border-b border-stone-400 py-0"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setName(category.name);
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <div className="flex items-center gap-2 group">
      <button
        type="button"
        className="text-sm font-bold hover:underline cursor-pointer text-left"
        onClick={() => {
          setName(category.name);
          setEditing(true);
        }}
      >
        {category.name}
      </button>
      <button
        type="button"
        className="opacity-0 group-hover:opacity-100 transition-opacity text-stone-400 hover:text-red-500"
        title="Delete group"
        onClick={() => ledger.removeBudgetCategory(category)}
      >
        <Trash2 size={14} />
      </button>
    </div>
  );
});

const BudgetRow = observer(function BudgetRow({
  budget,
  ledger,
  currentMonth,
  isSelected,
  isEditing,
  onSelect,
  onEdit,
  onCloseEdit,
}: {
  budget: Budget;
  ledger: Ledger;
  currentMonth: Date;
  isSelected: boolean;
  isEditing: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onCloseEdit: () => void;
}) {
  return (
    <tr
      className={twJoin(
        "cursor-pointer border-b border-stone-200",
        budget.isArchived && "bg-stone-50/50 text-stone-500",
        isSelected ? "bg-blue-50" : "hover:bg-stone-100"
      )}
      onClick={onSelect}
    >
      <td className="p-1 pl-8" />
      <td className="py-2 px-3 pr-2 text-sm align-middle">
        <div className="flex items-center">
          {budget.goal && (
            <GoalIndicator goal={budget.goal} month={currentMonth} className="mr-2" />
          )}
          {budget.name}
        </div>
      </td>
      <td className="align-middle" {...stopPropagation}>
        {isEditing ? (
          <AssignmentInput
            budget={budget}
            ledger={ledger}
            currentMonth={currentMonth}
            onClose={onCloseEdit}
          />
        ) : (
          <button type="button" className="py-2 px-3 pr-2 text-sm" onClick={onEdit}>
            <AmountCell amount={ledger.budgetAssignedForMonth(budget, currentMonth)} />
          </button>
        )}
      </td>
      <td className="align-middle" {...stopPropagation}>
        <ActivityPopover budget={budget} currentMonth={currentMonth} ledger={ledger} />
      </td>
      <td className="py-2 pr-2" {...stopPropagation}>
        <MoveMoneyPopover sourceBudget={budget} currentMonth={currentMonth} ledger={ledger} />
      </td>
    </tr>
  );
});

function GroupRow({ children }: { children: React.ReactNode }) {
  return (
    <tr className="border-b border-stone-200 bg-stone-50">
      <td className="p-1 pl-8" />
      <td colSpan={4} className="py-2 px-3 pr-2 text-sm font-bold">
        {children}
      </td>
    </tr>
  );
}

interface BudgetTableProps {
  ledger: Ledger;
  currentMonth: Date;
  filters?: FilterState;
}

export const BudgetTable = observer(function BudgetTable({
  currentMonth,
  ledger,
  filters = emptyFilterState,
}: BudgetTableProps) {
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const [editing, setEditing] = useState<{ budget: Budget; month: Date } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  // Handle Escape key to close panel
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedBudget) {
        setSelectedBudget(null);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectedBudget]);

  const filterSpec = budgetFilters(ledger, currentMonth);
  const visible = ledger.budgets.filter(
    (budget) => !budget.isToBeBudgeted && matchesFilters(budget, filterSpec, filters)
  );
  const active = visible.filter((budget) => !budget.isArchived);
  const archived = visible.filter((budget) => budget.isArchived);
  const groups = [
    ...ledger.budgetCategories.map((category) => ({
      key: category.id,
      header: <CategoryHeader category={category} ledger={ledger} />,
      budgets: active.filter((budget) => budget.budgetCategory === category),
    })),
    {
      key: "uncategorized",
      header: "Uncategorized",
      budgets: active.filter((budget) => !budget.budgetCategory),
    },
  ].filter((group) => group.budgets.length > 0);

  const row = (budget: Budget) => (
    <BudgetRow
      key={budget.id}
      budget={budget}
      ledger={ledger}
      currentMonth={currentMonth}
      isSelected={selectedBudget === budget}
      isEditing={editing?.budget === budget && isSameMonth(editing.month, currentMonth)}
      onSelect={() => setSelectedBudget(budget)}
      onEdit={() => setEditing({ budget, month: currentMonth })}
      onCloseEdit={() => setEditing(null)}
    />
  );

  return (
    <div className="flex h-full bg-card">
      <div className="flex-1 overflow-auto min-w-0">
        <table className="table w-full table-fixed">
          <thead className="sticky top-0 bg-card z-10">
            <tr className="border-b border-stone-300">
              <th className="w-[64px] p-1 pl-8" />
              <th className="px-3 pr-2">
                <HeaderCell>Budget</HeaderCell>
              </th>
              <th className="w-[160px] px-3 pr-2">
                <HeaderCell alignRight>Budgeted</HeaderCell>
              </th>
              <th className="w-[160px] px-3 pr-2">
                <HeaderCell alignRight>Activity</HeaderCell>
              </th>
              <th className="w-[160px] pr-2">
                <HeaderCell alignRight>Available</HeaderCell>
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <Fragment key={group.key}>
                <GroupRow>{group.header}</GroupRow>
                {group.budgets.map(row)}
              </Fragment>
            ))}
            {archived.length > 0 && (
              <tr className="border-b border-stone-200">
                <td className="p-1 pl-8" />
                <td colSpan={4} className="py-2 px-3 pr-2">
                  <button
                    type="button"
                    className="flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-700"
                    onClick={() => setShowArchived(!showArchived)}
                  >
                    <Archive size={14} />
                    {showArchived ? "Hide" : "Show"} archived ({archived.length})
                  </button>
                </td>
              </tr>
            )}
            {showArchived && archived.map(row)}
          </tbody>
        </table>
      </div>
      <BudgetPanel
        budget={selectedBudget}
        currentMonth={currentMonth}
        onClose={() => setSelectedBudget(null)}
      />
    </div>
  );
});
