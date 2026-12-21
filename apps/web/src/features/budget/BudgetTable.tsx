import type { Edge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/types";
import { isSameMonth, startOfMonth, subMonths } from "date-fns";
import {
  Archive,
  CheckCircle2,
  ChevronRight,
  Circle,
  Plus,
  SearchX,
  Trash2,
  Wallet,
} from "lucide-react";
import { observer } from "mobx-react-lite";
import { Fragment, useEffect, useRef, useState } from "react";
import { twJoin } from "tailwind-merge";
import { CommandMenuContent } from "@/app/CommandMenu";
import { type Command, useCommands } from "@/app/commands";
import { Currency } from "@/components/Currency";
import { EmptyState } from "@/components/EmptyState";
import { CellFields, cellInputClass } from "@/components/fields";
import { AmountCell, HeaderCell } from "@/components/Table";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { evaluateAmount } from "@/lib/amountExpression";
import { emptyFilterState, type FilterState, matchesFilters } from "@/lib/filters";
import { cn } from "@/lib/utils";
import { Budget, type BudgetCategory } from "@/models/Budget";
import type { Goal } from "@/models/Goal";
import type { BudgetPlace, Ledger } from "@/models/Ledger";
import { serializeDate } from "@/utils/dateSerialize";
import { formatCurrency, formatCurrencyInput } from "@/utils/formatting";
import { ActivityPopover } from "./ActivityPopover";
import { BudgetPanel } from "./BudgetPanel";
import { deleteGroup, envelopeCommands, groupCommands } from "./budgetCommands";
import {
  useBudgetDragging,
  useBudgetRowDrag,
  useGroupDragging,
  useGroupRowDrag,
} from "./budgetDragAndDrop";
import { budgetFilters } from "./budgetFilters";
import { MoveMoneyPopover } from "./MoveMoneyPopover";
import type { NewBudget } from "./NewBudgetDialog";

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
            className="amount tabular-nums text-right"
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

/** A group's name, renamed in place, and a button to delete the group */
const CategoryHeader = observer(function CategoryHeader({
  category,
  ledger,
  editing,
  onEditingChange,
}: {
  category: BudgetCategory;
  ledger: Ledger;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
}) {
  const [name, setName] = useState(category.name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    setName(category.name);
    // Once the name is in
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [editing, category]);

  const commit = () => {
    const trimmed = name.trim();
    if (trimmed && trimmed !== category.name) category.setName(trimmed);
    onEditingChange(false);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        aria-label="Group name"
        className={cn(cellInputClass, "w-auto font-semibold")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") onEditingChange(false);
        }}
      />
    );
  }

  return (
    <div className="flex items-center gap-2 group">
      <button
        type="button"
        className="cursor-pointer text-left text-sm font-semibold hover:underline"
        onClick={() => onEditingChange(true)}
      >
        {category.name}
      </button>
      <button
        type="button"
        className="opacity-0 group-hover:opacity-100 transition-opacity text-ink-faint hover:text-negative-ink"
        title="Delete group"
        onClick={() => deleteGroup(ledger, category)}
      >
        <Trash2 size={14} />
      </button>
    </div>
  );
});

/** Where a dragged row would go: a line along the row's top or bottom */
function DropLine({ edge }: { edge: Edge | null }) {
  if (!edge) return null;
  return (
    <div
      className={twJoin(
        "pointer-events-none absolute right-6 left-8 z-1 h-0.5 rounded-full bg-selection",
        edge === "top" ? "-top-px" : "-bottom-px"
      )}
    />
  );
}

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
      data-budget-id={budget.id}
      className={twJoin(
        "relative cursor-pointer border-b border-line",
        budget.isArchived && "text-ink-muted",
        dragging && "opacity-40",
        isSelected ? "bg-selection-soft" : "hover:bg-subtle"
      )}
      onClick={onSelect}
    >
      <td className="pl-8 align-middle">
        <DropLine edge={edge} />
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
const groupTotalClass = "py-2 text-right text-sm font-semibold amount tabular-nums text-ink-muted";

const GroupRow = observer(function GroupRow({
  children,
  category,
  budgets,
  ledger,
  currentMonth,
  collapsed,
  draggable,
  onToggle,
}: {
  children: React.ReactNode;
  /** Null for "No group" */
  category: BudgetCategory | null;
  budgets: Budget[];
  ledger: Ledger;
  currentMonth: Date;
  collapsed: boolean;
  draggable: boolean;
  /** Left out when there is nothing to collapse */
  onToggle?: () => void;
}) {
  const ref = useRef<HTMLTableRowElement>(null);
  const { over, edge, dragging } = useGroupRowDrag(ref, category, ledger, draggable);
  const total = (amount: (budget: Budget) => number) =>
    formatCurrency(budgets.reduce((sum, budget) => sum + amount(budget), 0));
  const name = category?.name ?? "No group";
  return (
    <tr
      ref={ref}
      data-group-id={category?.id}
      className={cn(
        "relative border-b border-line",
        over ? "bg-selection-soft" : "bg-ground/50",
        dragging && "opacity-40",
        onToggle && "cursor-pointer"
      )}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button,input")) return;
        onToggle?.();
      }}
    >
      <td className="pl-8">
        <DropLine edge={edge} />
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

const groupKey = (category: BudgetCategory | null) => category?.id ?? "uncategorized";

const scrollToBudget = (budget: Budget) =>
  requestAnimationFrame(() =>
    document.querySelector(`[data-budget-id="${budget.id}"]`)?.scrollIntoView({ block: "nearest" })
  );

interface BudgetTableProps {
  ledger: Ledger;
  currentMonth: Date;
  filters?: FilterState;
  onNew: (request: NewBudget) => void;
}

export const BudgetTable = observer(function BudgetTable({
  currentMonth,
  ledger,
  filters = emptyFilterState,
  onNew,
}: BudgetTableProps) {
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const [editing, setEditing] = useState<{ budget: Budget; month: Date } | null>(null);
  const [renaming, setRenaming] = useState<BudgetCategory | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [collapsed, toggleCollapsed] = useCollapsedGroups();
  // What the context menu acts on
  const [menuTarget, setMenuTarget] = useState<Budget | BudgetCategory | null>(null);
  const dragging = useBudgetDragging();
  const draggingGroup = useGroupDragging();
  const filtering = filters.query.trim() !== "" || filters.enabledToggles.size > 0;

  const filterSpec = budgetFilters(ledger, currentMonth);
  const visible = ledger.budgets.filter(
    (budget) => !budget.isToBeBudgeted && matchesFilters(budget, filterSpec, filters)
  );
  const active = visible.filter((budget) => !budget.isArchived);
  const archived = visible.filter((budget) => budget.isArchived);
  // Empty groups show unless filtering, so envelopes can be dragged in; No group only while dragging
  const groups = [
    ...ledger.budgetCategories.map((category) => ({
      key: groupKey(category),
      category,
      budgets: active.filter((budget) => budget.budgetCategory === category),
    })),
    {
      key: groupKey(null),
      category: null,
      budgets: active.filter((budget) => !budget.budgetCategory),
    },
  ].filter((group) => group.budgets.length > 0 || (group.category ? !filtering : dragging));
  // While filtering, every match shows; while a group is dragged, only the groups
  const isCollapsed = (key: string) => draggingGroup || (!filtering && collapsed.has(key));
  const expand = (category: BudgetCategory | null) => {
    if (collapsed.has(groupKey(category))) toggleCollapsed(groupKey(category));
  };

  // The envelopes as shown, for moving the selection with the keyboard
  const shown = [
    ...groups.flatMap((group) => (isCollapsed(group.key) ? [] : group.budgets)),
    ...(showArchived ? archived : []),
  ];

  const select = (budget: Budget) => {
    setSelectedBudget(budget);
    scrollToBudget(budget);
  };

  const moveSelection = (delta: number) => {
    if (shown.length === 0) return;
    const index = selectedBudget ? shown.indexOf(selectedBudget) : -1;
    select(
      index === -1
        ? shown[delta > 0 ? 0 : shown.length - 1]!
        : shown[Math.min(Math.max(index + delta, 0), shown.length - 1)]!
    );
  };

  /** Where moving an envelope one place up or down puts it: past the end of its group, into the next */
  const steps = (budget: Budget) => {
    if (filtering || budget.isArchived) return {};
    const g = groups.findIndex((group) => group.budgets.includes(budget));
    if (g === -1) return {};
    const { budgets } = groups[g]!;
    const i = budgets.indexOf(budget);
    const go = (place: BudgetPlace, into: BudgetCategory | null) => () => {
      ledger.moveBudget(budget, place);
      expand(into);
      scrollToBudget(budget);
    };
    const previous = groups[g - 1];
    const next = groups[g + 1];
    return {
      moveUp:
        i > 0
          ? go({ before: budgets[i - 1]! }, budget.budgetCategory)
          : previous
            ? go({ lastIn: previous.category }, previous.category)
            : undefined,
      moveDown:
        i < budgets.length - 1
          ? go({ after: budgets[i + 1]! }, budget.budgetCategory)
          : next
            ? go({ firstIn: next.category }, next.category)
            : budget.budgetCategory
              ? go({ firstIn: null }, null)
              : undefined,
    };
  };

  const commandsForBudget = (budget: Budget) =>
    envelopeCommands(budget, {
      editAssigned: () => setEditing({ budget, month: currentMonth }),
      // Through its button, so it opens as it does when clicked
      moveMoney: () =>
        setTimeout(() =>
          document
            .querySelector<HTMLElement>(`[data-budget-id="${budget.id}"] [data-move-money]`)
            ?.click()
        ),
      ...steps(budget),
    });

  const commandsForGroup = (category: BudgetCategory) => {
    const categories = ledger.budgetCategories;
    const i = categories.indexOf(category);
    const key = groupKey(category);
    return groupCommands(ledger, category, {
      collapsed: collapsed.has(key),
      rename: () => setRenaming(category),
      newEnvelope: () => onNew({ kind: "envelope", group: category }),
      toggleCollapsed:
        !filtering && groups.find((group) => group.key === key)?.budgets.length
          ? () => toggleCollapsed(key)
          : undefined,
      moveUp:
        i > 0
          ? () => ledger.moveBudgetCategory(category, { before: categories[i - 1]! })
          : undefined,
      moveDown:
        i < categories.length - 1
          ? () => ledger.moveBudgetCategory(category, { after: categories[i + 1]! })
          : undefined,
    });
  };

  const navigation: Command[] = editing
    ? []
    : [
        {
          id: "next-envelope",
          label: "Next envelope",
          keys: ["arrowdown", "j"],
          run: () => moveSelection(1),
        },
        {
          id: "previous-envelope",
          label: "Previous envelope",
          keys: ["arrowup", "k"],
          run: () => moveSelection(-1),
        },
        ...(selectedBudget
          ? [
              {
                id: "close-envelope",
                label: "Close",
                keys: ["escape"],
                run: () => setSelectedBudget(null),
              },
            ]
          : []),
      ].map((command) => ({ ...command, group: "select" as const, hidden: true }));

  useCommands([
    ...(selectedBudget && !editing ? commandsForBudget(selectedBudget) : []),
    ...navigation,
  ]);

  // Right-clicking an envelope or a group offers its commands
  const handleContextMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const budgetId = target.closest<HTMLElement>("[data-budget-id]")?.dataset.budgetId;
    const groupId = target.closest<HTMLElement>("[data-group-id]")?.dataset.groupId;
    setMenuTarget(
      (budgetId && ledger.getBudgetByID(budgetId)) ||
        (groupId && ledger.getBudgetCategoryByID(groupId)) ||
        null
    );
  };
  const menuCommands =
    menuTarget instanceof Budget
      ? commandsForBudget(menuTarget)
      : menuTarget
        ? commandsForGroup(menuTarget)
        : [];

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

  const empty = visible.length === 0 && (
    <tr>
      <td colSpan={5}>
        {filtering ? (
          <EmptyState icon={SearchX} title="Nothing matches">
            No envelopes match these filters.
          </EmptyState>
        ) : (
          <EmptyState
            icon={Wallet}
            title="No envelopes yet"
            actions={
              <Button variant="primary" onClick={() => onNew({ kind: "envelope" })}>
                <Plus />
                New envelope
              </Button>
            }
          >
            An envelope holds money for one purpose: rent, groceries, a holiday.
          </EmptyState>
        )}
      </td>
    </tr>
  );

  return (
    <div className="flex h-full bg-surface">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: picks the context menu's target; its commands are on the keyboard and in the palette too */}
          <div className="flex-1 overflow-auto min-w-0" onContextMenu={handleContextMenu}>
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
                  const groupCollapsed = isCollapsed(group.key);
                  const canCollapse = !filtering && group.budgets.length > 0;
                  return (
                    <Fragment key={group.key}>
                      <GroupRow
                        category={group.category}
                        budgets={group.budgets}
                        ledger={ledger}
                        currentMonth={currentMonth}
                        collapsed={groupCollapsed}
                        draggable={!filtering && renaming !== group.category}
                        onToggle={canCollapse ? () => toggleCollapsed(group.key) : undefined}
                      >
                        {group.category ? (
                          <CategoryHeader
                            category={group.category}
                            ledger={ledger}
                            editing={renaming === group.category}
                            onEditingChange={(on) => setRenaming(on ? group.category : null)}
                          />
                        ) : (
                          "No group"
                        )}
                      </GroupRow>
                      {!groupCollapsed && group.budgets.map(row)}
                    </Fragment>
                  );
                })}
                {empty}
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
        </ContextMenuTrigger>
        <CommandMenuContent commands={menuCommands} />
      </ContextMenu>
      <BudgetPanel
        budget={selectedBudget}
        currentMonth={currentMonth}
        onClose={() => setSelectedBudget(null)}
      />
    </div>
  );
});
