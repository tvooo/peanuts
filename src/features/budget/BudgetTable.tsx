import { isSameMonth, startOfMonth, subMonths } from "date-fns";
import { Archive, CheckCircle2, ChevronRight, Circle, Trash2 } from "lucide-react";
import { observer } from "mobx-react-lite";
import { Fragment, useEffect, useRef, useState } from "react";
import { twJoin } from "tailwind-merge";
import { Currency } from "@/components/Currency";
import { CellFields, cellInputClass } from "@/components/fields";
import { AmountCell, HeaderCell } from "@/components/Table";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { evaluateAmount } from "@/lib/amountExpression";
import { emptyFilterState, type FilterState, matchesFilters } from "@/lib/filters";
import { cn } from "@/lib/utils";
import type { Budget, BudgetCategory } from "@/models/Budget";
import type { Goal } from "@/models/Goal";
import type { Ledger } from "@/models/Ledger";
import { serializeDate } from "@/utils/dateSerialize";
import { formatCurrency, formatCurrencyInput } from "@/utils/formatting";
import { ActivityPopover } from "./ActivityPopover";
import { BudgetPanel } from "./BudgetPanel";
import { useBudgetDragging, useBudgetRowDrag, useGroupDrop } from "./budgetDragAndDrop";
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
  const current = ledger.budgetAssignedForMonth(budget, currentMonth);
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
  const assignedLastMonth = ledger.budgetAssignedForMonth(budget, lastMonth);

  const thisMonth = serializeDate(startOfMonth(currentMonth));
  const otherMonths = [...ledger.assignedByMonth(budget)]
    .filter(([month, amount]) => month !== thisMonth && amount !== 0)
    .map(([, amount]) => amount);
  const averageAssigned =
    otherMonths.length > 0
      ? Math.round(otherMonths.reduce((sum, amount) => sum + amount, 0) / otherMonths.length)
      : 0;

  const options: { label: string; amount: number }[] = [];
  if (goalAmount != null && goalAmount !== 0) options.push({ label: "Goal", amount: goalAmount });
  if (assignedLastMonth !== 0)
    options.push({ label: "Assigned last month", amount: assignedLastMonth });
  if (averageAssigned !== 0) options.push({ label: "Average assigned", amount: averageAssigned });

  return (
    <CellFields value>
      <Popover open={popoverOpen && options.length > 0} onOpenChange={setPopoverOpen}>
        <PopoverAnchor asChild>
          <Input
            autoFocus
            type="text"
            className="tabular-nums text-right"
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
          className="w-auto p-1.5"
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
                className="flex items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-subtle"
                onClick={() => handleQuickBudget(option.amount)}
              >
                <span className="text-ink-muted">{option.label}</span>
                <Currency className="font-semibold" amount={option.amount} />
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </CellFields>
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
            <CheckCircle2 size={14} className="text-positive-ink" />
          ) : (
            <Circle size={14} className="text-issue" />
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
        className={cn(cellInputClass, "w-auto font-semibold")}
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
        className="cursor-pointer text-left text-sm font-semibold hover:underline"
        onClick={() => {
          setName(category.name);
          setEditing(true);
        }}
      >
        {category.name}
      </button>
      <button
        type="button"
        className="opacity-0 group-hover:opacity-100 transition-opacity text-ink-faint hover:text-negative-ink"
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
  const ref = useRef<HTMLTableRowElement>(null);
  const { edge, dragging } = useBudgetRowDrag(
    ref,
    budget,
    ledger,
    !isEditing && !budget.isArchived
  );
  return (
    <tr
      ref={ref}
      className={twJoin(
        "relative cursor-pointer border-b border-line",
        budget.isArchived && "text-ink-muted",
        dragging && "opacity-40",
        isSelected ? "bg-selection-soft" : "hover:bg-subtle"
      )}
      onClick={onSelect}
    >
      <td className="pl-8 align-middle">
        {edge && (
          <div
            className={twJoin(
              "pointer-events-none absolute right-6 left-8 z-1 h-0.5 rounded-full bg-selection",
              edge === "top" ? "-top-px" : "-bottom-px"
            )}
          />
        )}
        {budget.goal && (
          <div className="flex justify-end">
            <GoalIndicator goal={budget.goal} month={currentMonth} className="flex" />
          </div>
        )}
      </td>
      <td className="truncate py-2 px-3 pr-2 text-sm align-middle">{budget.name}</td>
      <td className="align-middle" {...stopPropagation}>
        {isEditing ? (
          <AssignmentInput
            budget={budget}
            ledger={ledger}
            currentMonth={currentMonth}
            onClose={onCloseEdit}
          />
        ) : (
          <button type="button" className="w-full py-2 pr-2 text-sm" onClick={onEdit}>
            <AmountCell amount={ledger.budgetAssignedForMonth(budget, currentMonth)} />
          </button>
        )}
      </td>
      <td className="align-middle" {...stopPropagation}>
        <ActivityPopover budget={budget} currentMonth={currentMonth} ledger={ledger} />
      </td>
      <td className="py-2 pr-6" {...stopPropagation}>
        <MoveMoneyPopover sourceBudget={budget} currentMonth={currentMonth} ledger={ledger} />
      </td>
    </tr>
  );
});

// Group totals line up with the amounts below: the cells' padding plus AmountCell's own
const groupTotalClass = "py-2 text-right text-sm font-semibold tabular-nums text-ink-muted";

const GroupRow = observer(function GroupRow({
  children,
  category,
  budgets,
  ledger,
  currentMonth,
  collapsed,
  onToggle,
}: {
  children: React.ReactNode;
  /** Null for "No group" */
  category: BudgetCategory | null;
  budgets: Budget[];
  ledger: Ledger;
  currentMonth: Date;
  collapsed: boolean;
  /** Left out when there is nothing to collapse */
  onToggle?: () => void;
}) {
  const ref = useRef<HTMLTableRowElement>(null);
  const over = useGroupDrop(ref, category, ledger);
  const total = (amount: (budget: Budget) => number) =>
    formatCurrency(budgets.reduce((sum, budget) => sum + amount(budget), 0));
  const name = category?.name ?? "No group";
  return (
    <tr
      ref={ref}
      className={cn(
        "border-b border-line",
        over ? "bg-selection-soft" : "bg-ground/50",
        onToggle && "cursor-pointer"
      )}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button,input")) return;
        onToggle?.();
      }}
    >
      <td className="pl-8">
        {onToggle && (
          <div className="flex justify-end">
            <button
              type="button"
              aria-expanded={!collapsed}
              aria-label={`${collapsed ? "Expand" : "Collapse"} ${name}`}
              className="flex size-5 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-line/60 hover:text-ink"
              onClick={onToggle}
            >
              <ChevronRight
                size={14}
                className={cn("transition-transform", !collapsed && "rotate-90")}
              />
            </button>
          </div>
        )}
      </td>
      <td className="py-2 px-3 pr-2 text-sm font-semibold">{children}</td>
      {budgets.length > 0 ? (
        <>
          <td className={cn(groupTotalClass, "pr-5")}>
            {total((b) => ledger.budgetAssignedForMonth(b, currentMonth))}
          </td>
          <td className={cn(groupTotalClass, "pr-5")}>
            {total((b) => ledger.budgetActivityForMonth(b, currentMonth))}
          </td>
          <td className={cn(groupTotalClass, "pr-11")}>
            {total((b) => ledger.budgetAvailableForMonth(b, currentMonth))}
          </td>
        </>
      ) : (
        <td colSpan={3} />
      )}
    </tr>
  );
});

const COLLAPSED_GROUPS_KEY = "peanuts:collapsed-budget-groups";

/** Ids of collapsed groups ("uncategorized" for No group), kept in the browser, not the ledger */
function useCollapsedGroups() {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const toggle = (key: string) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify([...next]));
    setCollapsed(next);
  };
  return [collapsed, toggle] as const;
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
  const [collapsed, toggleCollapsed] = useCollapsedGroups();
  const dragging = useBudgetDragging();
  const filtering = filters.query.trim() !== "" || filters.enabledToggles.size > 0;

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
  // Empty groups show unless filtering, so envelopes can be dragged in; No group only while dragging
  const groups = [
    ...ledger.budgetCategories.map((category) => ({
      key: category.id,
      category,
      budgets: active.filter((budget) => budget.budgetCategory === category),
    })),
    {
      key: "uncategorized",
      category: null,
      budgets: active.filter((budget) => !budget.budgetCategory),
    },
  ].filter((group) => group.budgets.length > 0 || (group.category ? !filtering : dragging));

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
    <div className="flex h-full bg-surface">
      <div className="flex-1 overflow-auto min-w-0">
        <table className="table w-full table-fixed">
          <thead className="sticky top-0 bg-surface z-10">
            <tr className="border-b border-line bg-ground/50">
              <th className="w-[64px] p-1 pl-8" />
              <th className="px-3 pr-2">
                <HeaderCell>Budget</HeaderCell>
              </th>
              <th className="w-[160px] px-3 pr-5">
                <HeaderCell alignRight>Budgeted</HeaderCell>
              </th>
              <th className="w-[160px] px-3 pr-5">
                <HeaderCell alignRight>Activity</HeaderCell>
              </th>
              <th className="w-[160px] pr-9">
                <HeaderCell alignRight>Available</HeaderCell>
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => {
              // While filtering, every match shows
              const isCollapsed = !filtering && collapsed.has(group.key);
              const canCollapse = !filtering && group.budgets.length > 0;
              return (
                <Fragment key={group.key}>
                  <GroupRow
                    category={group.category}
                    budgets={group.budgets}
                    ledger={ledger}
                    currentMonth={currentMonth}
                    collapsed={isCollapsed}
                    onToggle={canCollapse ? () => toggleCollapsed(group.key) : undefined}
                  >
                    {group.category ? (
                      <CategoryHeader category={group.category} ledger={ledger} />
                    ) : (
                      "No group"
                    )}
                  </GroupRow>
                  {!isCollapsed && group.budgets.map(row)}
                </Fragment>
              );
            })}
            {archived.length > 0 && (
              <tr className="border-b border-line">
                <td className="p-1 pl-8" />
                <td colSpan={4} className="py-2 px-3 pr-2">
                  <button
                    type="button"
                    className="flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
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
