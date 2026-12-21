import { observer } from "mobx-react-lite";
import { useId, useState } from "react";
import { Combobox } from "@/components/Combobox";
import { Currency } from "@/components/Currency";
import { AmountCell } from "@/components/Table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { evaluateAmount } from "@/lib/amountExpression";
import type { Budget } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";
import { formatCurrencyInput } from "@/utils/formatting";
import { budgetOption, budgetOptions } from "./entryOptions";

interface MoveMoneyPopoverProps {
  sourceBudget: Budget;
  currentMonth: Date;
  ledger: Ledger;
}

export const MoveMoneyPopover = observer(function MoveMoneyPopover({
  sourceBudget,
  currentMonth,
  ledger,
}: MoveMoneyPopoverProps) {
  const [open, setOpen] = useState(false);
  const [amountInput, setAmountInput] = useState("");
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  /** Out of this envelope, or into it from the selected one */
  const [direction, setDirection] = useState<"out" | "in">("out");
  const [note, setNote] = useState("");
  const noteId = useId();
  const options = budgetOptions(ledger, { excludeBudgetId: sourceBudget.id });
  const typedAmount = evaluateAmount(amountInput) ?? 0;
  const availableAmount = ledger.budgetAvailableForMonth(sourceBudget, currentMonth);
  const isOverspent = availableAmount < 0;
  const overspentAmount = Math.abs(availableAmount);

  // When covering an overspend, never pull more than the source budget actually has
  // available — otherwise we'd just push the source into overspending instead.
  const selectedAvailable = selectedBudget
    ? ledger.budgetAvailableForMonth(selectedBudget, currentMonth)
    : 0;
  const coverAmount = Math.min(overspentAmount, Math.max(0, selectedAvailable));

  const handleMove = () => {
    if (!selectedBudget) return;

    // In overspent mode, amount is capped to the source's available; otherwise parse input
    const amount = isOverspent ? coverAmount : typedAmount;
    if (amount <= 0) return;

    // Covering an overspend always moves into this envelope
    const into = isOverspent || direction === "in";
    const from = into ? selectedBudget : sourceBudget;
    const to = into ? sourceBudget : selectedBudget;

    ledger.moveAssigned(from, to, currentMonth, amount, note.trim());
    handleOpenChange(false);
  };

  // Out of the envelope, the amount starts at everything available; in, it starts empty
  const prefill = (forDirection: "out" | "in") =>
    forDirection === "out" && availableAmount > 0 ? formatCurrencyInput(availableAmount) : "";

  const changeDirection = (next: "out" | "in") => {
    if (amountInput === prefill(direction)) setAmountInput(prefill(next));
    setDirection(next);
  };

  const handleOpenChange = (newOpen: boolean) => {
    setOpen(newOpen);
    setAmountInput(newOpen && !isOverspent ? prefill("out") : "");
    setSelectedBudget(null);
    setDirection("out");
    setNote("");
  };

  const noteField = (
    <div className="space-y-2">
      <Label htmlFor={noteId}>Note</Label>
      <Input
        id={noteId}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional"
      />
    </div>
  );

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-move-money
          className="w-full text-left"
          onClick={(e) => e.stopPropagation()}
        >
          <AmountCell amount={availableAmount} highlightNegativeAmount chip />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-72"
        align="end"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            handleMove();
          }}
        >
          {isOverspent ? (
            <>
              <div className="space-y-2">
                <h4 className="font-medium text-sm">Cover overspending</h4>
                <p className="text-sm text-ink-muted">
                  <Currency amount={overspentAmount} /> needed for{" "}
                  <span className="font-medium text-ink">{sourceBudget.name}</span>
                </p>
              </div>

              <div className="space-y-2">
                <Label>From budget</Label>
                <Combobox
                  options={options}
                  value={selectedBudget ? budgetOption(selectedBudget) : null}
                  onChange={(choice) => setSelectedBudget(choice === "split" ? null : choice)}
                  placeholder="Select budget..."
                  autoFocus
                />
                {selectedBudget && coverAmount < overspentAmount && (
                  <p className="text-xs text-ink-muted">
                    {coverAmount > 0 ? (
                      <>
                        Only <Currency amount={coverAmount} /> available here —{" "}
                        <Currency amount={overspentAmount - coverAmount} /> will stay overspent.
                      </>
                    ) : (
                      <>Nothing available in this budget to move.</>
                    )}
                  </p>
                )}
              </div>

              {noteField}

              <Button
                variant="primary"
                type="submit"
                className="w-full"
                disabled={!selectedBudget || coverAmount <= 0}
              >
                {coverAmount > 0 && coverAmount < overspentAmount ? (
                  <>
                    Cover <Currency amount={coverAmount} />
                  </>
                ) : (
                  "Cover"
                )}
              </Button>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <h4 className="font-medium text-sm">Move money</h4>
                <p className="text-sm text-ink-muted truncate">{sourceBudget.name}</p>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    className="flex-1"
                    pressed={direction === "out"}
                    onClick={() => changeDirection("out")}
                  >
                    Move out
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="flex-1"
                    pressed={direction === "in"}
                    onClick={() => changeDirection("in")}
                  >
                    Move in
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="amount">Amount</Label>
                <Input
                  id="amount"
                  type="text"
                  className="amount tabular-nums"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="0,00"
                  autoFocus
                />
              </div>

              <div className="space-y-2">
                <Label>{direction === "out" ? "To budget" : "From budget"}</Label>
                <Combobox
                  options={options}
                  value={selectedBudget ? budgetOption(selectedBudget) : null}
                  onChange={(choice) => setSelectedBudget(choice === "split" ? null : choice)}
                  placeholder="Select budget..."
                />
              </div>

              {noteField}

              <Button
                variant="primary"
                type="submit"
                className="w-full"
                disabled={!selectedBudget || typedAmount <= 0}
              >
                Move
              </Button>
            </>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
});
