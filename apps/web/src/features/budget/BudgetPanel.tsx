import { format } from "date-fns";
import { Star, Target, Trash2, X } from "lucide-react";
import { runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import { notify } from "@/app/toast";
import { AmountInput } from "@/components/AmountInput";
import { Currency } from "@/components/Currency";
import { ChoiceGroup, Field, FieldSection } from "@/components/Field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { Budget } from "@/models/Budget";
import { Goal, type GoalType } from "@/models/Goal";
import type { Move } from "@/models/Move";
import { useLedger } from "@/utils/useLedger";
import { budgetOption } from "./entryOptions";

interface BudgetPanelProps {
  budget: Budget | null;
  currentMonth: Date;
  onClose: () => void;
}

export const BudgetPanel = observer(function BudgetPanel({
  budget,
  currentMonth,
  onClose,
}: BudgetPanelProps) {
  const { ledger } = useLedger();
  const [isEditingGoal, setIsEditingGoal] = useState(false);
  const [goalType, setGoalType] = useState<GoalType>("available");
  const [goalAmount, setGoalAmount] = useState<number | null>(null);

  const goal = budget?.goal;

  const handleStartEditGoal = () => {
    if (goal) {
      setGoalType(goal.type);
      setGoalAmount(goal.targetAmount);
    } else {
      setGoalType("available");
      setGoalAmount(null);
    }
    setIsEditingGoal(true);
  };

  const handleSaveGoal = () => {
    if (!budget || !ledger) return;

    const targetAmount = goalAmount ?? 0;
    if (targetAmount <= 0) return;

    runInAction(() => {
      if (goal) {
        // Update existing goal
        goal.setType(goalType);
        goal.setTargetAmount(targetAmount);
      } else {
        // Create new goal
        const newGoal = new Goal({ id: null, ledger });
        newGoal.type = goalType;
        newGoal.targetAmount = targetAmount;
        newGoal.budget = budget;
        ledger.goals.push(newGoal);
        ledger.incrementVersion();
      }
    });
    setIsEditingGoal(false);
  };

  const handleArchiveGoal = () => {
    if (!goal) return;
    goal.setIsArchived(true);
    setIsEditingGoal(false);
  };

  const handleCancelGoal = () => {
    setIsEditingGoal(false);
  };

  if (!budget) return null;

  const progress = goal?.progressForMonth(currentMonth);

  return (
    <aside className="flex w-80 shrink-0 flex-col overflow-y-auto border-l border-line bg-surface">
      <div className="flex items-start gap-2 px-6 pt-6 pb-4">
        <h2 className="min-w-0 flex-1 truncate text-lg font-bold tracking-tight">
          {budget.name || "Unnamed envelope"}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => budget.setIsFavorited(!budget.isFavorited)}
          title={budget.isFavorited ? "Remove from favorites" : "Add to favorites"}
          aria-label={budget.isFavorited ? "Remove from favorites" : "Add to favorites"}
          aria-pressed={budget.isFavorited}
        >
          <Star className={budget.isFavorited ? "fill-issue text-issue" : "text-ink-muted"} />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
          <X />
        </Button>
      </div>

      <div className="flex flex-col gap-6 px-6 pb-6">
        <FieldSection title="Envelope">
          <Field label="Name">
            <Input
              value={budget.name}
              aria-invalid={!budget.name.trim()}
              onChange={(e) => budget.setName(e.target.value)}
              placeholder="Car repair"
            />
          </Field>
          <Field label="Group">
            <NativeSelect
              value={budget.budgetCategory?.id || ""}
              onChange={(e) => {
                const budgetCategory = ledger?.getBudgetCategoryByID(e.target.value);
                budget.setBudgetCategory(budgetCategory || null);
              }}
            >
              <option value="">No group</option>
              {ledger?.budgetCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Note">
            <Textarea
              value={budget.note}
              onChange={(e) => budget.setNote(e.target.value)}
              placeholder="What is this envelope for?"
            />
          </Field>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is a labelable button inside */}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={budget.isArchived}
              onCheckedChange={(checked) => budget.setIsArchived(checked === true)}
            />
            Archived
            <span className="text-ink-muted">· hidden from the budget</span>
          </label>
        </FieldSection>

        <FieldSection title="Goal" className="border-t border-line pt-6">
          {!isEditingGoal && !goal && (
            <Button onClick={handleStartEditGoal}>
              <Target />
              Set a goal
            </Button>
          )}

          {!isEditingGoal && goal && progress && (
            <>
              <div className="flex flex-col gap-2 rounded-lg bg-subtle px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold">
                    {goal.type === "monthly_assignment" ? "Assign each month" : "Save up"}
                  </span>
                  <Currency className="text-sm" amount={goal.targetAmount} />
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-line">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      progress.isComplete ? "bg-positive" : "bg-issue"
                    )}
                    style={{ width: `${Math.min(100, progress.percentage)}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-ink-muted">
                  <Currency amount={progress.current} />
                  <span className={cn("tabular-nums", progress.isComplete && "text-positive-ink")}>
                    {progress.isComplete ? "Reached" : `${Math.round(progress.percentage)}%`}
                  </span>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={handleStartEditGoal}>
                  Edit goal
                </Button>
                <Button variant="ghost" size="sm" onClick={handleArchiveGoal}>
                  Remove goal
                </Button>
              </div>
            </>
          )}

          {isEditingGoal && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                handleSaveGoal();
              }}
            >
              <ChoiceGroup
                name="goal-type"
                value={goalType}
                onChange={setGoalType}
                choices={[
                  {
                    value: "available",
                    label: "Save up",
                    description: "Reach an amount over several months",
                  },
                  {
                    value: "monthly_assignment",
                    label: "Assign each month",
                    description: "Put the same amount in every month",
                  },
                ]}
              />
              <Field label="Target">
                <AmountInput value={goalAmount} onCommit={setGoalAmount} placeholder="0,00" />
              </Field>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  type="submit"
                  disabled={!goalAmount || goalAmount <= 0}
                >
                  Save goal
                </Button>
                <Button variant="ghost" size="sm" type="button" onClick={handleCancelGoal}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </FieldSection>

        <FieldSection
          title={`Moves in ${format(currentMonth, "MMMM")}`}
          className="border-t border-line pt-6"
        >
          <MoveList budget={budget} month={currentMonth} />
        </FieldSection>
      </div>
    </aside>
  );
});

/** Money moved into and out of `budget` in `month`, newest first */
const MoveList = observer(function MoveList({ budget, month }: { budget: Budget; month: Date }) {
  const { ledger } = useLedger();
  if (!ledger) return null;
  const moves = ledger.movesFor(budget, month);
  if (moves.length === 0) {
    return <p className="text-sm text-ink-muted">No money moved this month.</p>;
  }

  const remove = (move: Move) => {
    ledger.removeMove(move);
    notify("Move deleted", () => ledger.restoreMove(move));
  };

  return (
    <ul className="-mx-2 flex flex-col">
      {moves.map((move) => {
        const amount = move.amountFor(budget);
        const other = move.otherThan(budget);
        return (
          <li
            key={move.id}
            className="group flex items-start gap-3 rounded-md px-2 py-1.5 hover:bg-subtle"
          >
            <span className="w-12 shrink-0 pt-0.5 text-xs text-ink-muted tabular-nums">
              {format(move.createdAt, "d MMM")}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">
                {amount > 0 ? "From " : "To "}
                {other ? budgetOption(other).label : "Unknown envelope"}
              </div>
              {move.note && <div className="truncate text-xs text-ink-muted">{move.note}</div>}
            </div>
            <Currency className="text-sm" amount={amount} />
            <Button
              variant="ghost"
              size="icon-sm"
              className="-my-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label="Delete move"
              title="Delete move"
              onClick={() => remove(move)}
            >
              <Trash2 />
            </Button>
          </li>
        );
      })}
    </ul>
  );
});
