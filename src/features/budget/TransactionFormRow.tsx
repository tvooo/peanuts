import { Split } from "lucide-react";
import { observer } from "mobx-react-lite";
import * as React from "react";
import { AmountInput, outInFields } from "@/components/AmountInput";
import { Combobox } from "@/components/Combobox";
import { DatePicker } from "@/components/DatePicker";
import { CellFields } from "@/components/fields";
import { FormActionButtons, rowStyles } from "@/components/Table";
import { Input } from "@/components/ui/input";
import { useTransactionFormKeyboard } from "@/hooks/useTransactionFormKeyboard";
import { cn } from "@/lib/utils";
import type { Payee } from "@/models/Payee";
import type { Transaction } from "@/models/Transaction";
import { useLedger } from "@/utils/useLedger";
import {
  type BudgetChoice,
  budgetOption,
  budgetOptions,
  type PayeeChoice,
  payeeOption,
  payeeOptions,
} from "./entryOptions";
import { isNewBudget, isNewPayee, newBudget, newPayee } from "./newEntries";

interface TransactionFormRowProps {
  transaction: Transaction;
  onSave: () => void;
  onCancel: () => void;
  onConvertToTransfer?: (accountId: string) => void;
  /** Focus the payee instead of the date, e.g. after a transfer became this transaction */
  focusPayee?: boolean;
}

const rowClasses = cn(rowStyles.formRow, "border-t-2");

export const TransactionFormRow = observer(function TransactionFormRow({
  transaction,
  onSave,
  onCancel,
  onConvertToTransfer,
  focusPayee,
}: TransactionFormRowProps) {
  const ledger = useLedger().ledger!;
  const posting = transaction.postings[0]!;
  const dateInputRef = React.useRef<HTMLInputElement>(null);
  const payeeInputRef = React.useRef<HTMLInputElement>(null);

  const { handleKeyDown, handleCancel, handleSave } = useTransactionFormKeyboard({
    onSave,
    onCancel,
    validate: () => (transaction.date ? null : dateInputRef.current),
  });

  // A layout effect, so a Tab that converted the row moves on from the new row's field
  // biome-ignore lint/correctness/useExhaustiveDependencies: on mount only
  React.useLayoutEffect(() => {
    (focusPayee ? payeeInputRef : dateInputRef).current?.focus();
  }, []);

  // A payee fills in the category it was last used with, unless one is set
  const setPayee = (payee: Payee | null) => {
    transaction.payee = payee;
    if (!transaction.needsCategory) return;
    const lastBudget = payee && ledger.getLastBudgetForPayee(payee.id);
    if (lastBudget && !posting.budget) posting.setBudget(lastBudget);
  };

  const choosePayee = (choice: PayeeChoice | null) => {
    if (choice && "account" in choice) onConvertToTransfer?.(choice.account.id);
    else setPayee(choice?.payee ?? null);
  };

  const chooseBudget = (choice: BudgetChoice) => {
    if (choice === "split") transaction.addPosting();
    else posting.setBudget(choice);
  };

  const amount = outInFields(posting.amount, (cents) => posting.setAmount(cents));

  return (
    <CellFields value>
      <tr
        className={cn(rowClasses, !transaction.needsCategory && "border-b-2")}
        onKeyDown={handleKeyDown}
      >
        <td className="p-1 pl-8" />
        <td className="py-2 pr-2">
          <DatePicker
            ref={dateInputRef}
            aria-label="Date"
            className="tabular-nums"
            value={transaction.date}
            onChange={(date) => {
              transaction.date = date;
            }}
          />
        </td>
        <td className="pr-2">
          <Combobox
            ref={payeeInputRef}
            aria-label="Payee"
            placeholder="Payee"
            noun="payee"
            options={payeeOptions(ledger, transaction.account?.id)}
            value={transaction.payee ? payeeOption(transaction.payee) : null}
            isNew={isNewPayee(ledger, transaction.payee)}
            onChange={choosePayee}
            onCreate={(name) => setPayee(newPayee(ledger, name))}
          />
        </td>
        <td className="pr-2">
          {/* In a tracking account a category would have no effect */}
          {transaction.needsCategory && (
            <Combobox
              aria-label="Category"
              placeholder="Category"
              noun="category"
              options={budgetOptions(ledger, { split: true, none: true })}
              value={posting.budget ? budgetOption(posting.budget) : null}
              isNew={isNewBudget(ledger, posting.budget)}
              onChange={chooseBudget}
              onCreate={(name) => posting.setBudget(newBudget(ledger, name))}
            />
          )}
        </td>
        <td className="pr-2">
          <Input
            aria-label="Note"
            value={posting.note}
            onChange={(e) => {
              posting.note = e.target.value;
            }}
          />
        </td>
        <td className="pr-2">
          <AmountInput aria-label="Out" {...amount.out} />
        </td>
        <td className="pr-2">
          <AmountInput aria-label="In" {...amount.in} />
        </td>
        <td className="pr-6 text-center">
          <FormActionButtons onSave={handleSave} onCancel={handleCancel} />
        </td>
      </tr>

      {/* Splitting divides an amount across categories, which tracking accounts don't use */}
      {transaction.needsCategory && (
        <tr className={cn(rowStyles.formRow, "border-b-2")}>
          <td colSpan={8} className="py-1 pl-8 pr-2">
            <button
              type="button"
              onClick={() => transaction.addPosting()}
              className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
            >
              <Split size={14} />
              Split Transaction
            </button>
          </td>
        </tr>
      )}
    </CellFields>
  );
});
