import { Plus, X } from "lucide-react";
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
import type { Ledger } from "@/models/Ledger";
import type { Transaction, TransactionPosting } from "@/models/Transaction";
import { useLedger } from "@/utils/useLedger";
import {
  budgetOption,
  budgetOptions,
  type PayeeChoice,
  payeeOption,
  payeeOptions,
} from "./entryOptions";
import { isNewBudget, isNewPayee, newBudget, newPayee } from "./newEntries";

const rowClasses = rowStyles.formRow;

interface PostingRowProps {
  ledger: Ledger;
  posting: TransactionPosting;
  transaction: Transaction;
  onKeyDown: (e: React.KeyboardEvent) => void;
}

const PostingRow = observer(function PostingRow({
  ledger,
  posting,
  transaction,
  onKeyDown,
}: PostingRowProps) {
  const amount = outInFields(posting.amount, (cents) => posting.setAmount(cents));

  return (
    <tr className={rowClasses} onKeyDown={onKeyDown}>
      {/* Checkbox, date and payee columns */}
      <td colSpan={3} />
      <td className="py-1 pr-2">
        {transaction.needsCategory && (
          <Combobox
            aria-label="Category"
            placeholder="Category"
            noun="category"
            options={budgetOptions(ledger, { none: true })}
            value={posting.budget ? budgetOption(posting.budget) : null}
            isNew={isNewBudget(ledger, posting.budget)}
            onChange={(choice) => posting.setBudget(choice === "split" ? null : choice)}
            onCreate={(name) => posting.setBudget(newBudget(ledger, name))}
          />
        )}
      </td>
      <td className="py-1 pr-2">
        <Input
          aria-label="Note"
          value={posting.note}
          onChange={(e) => {
            posting.note = e.target.value;
          }}
          placeholder="Note"
        />
      </td>
      <td className="py-1 pr-2">
        <AmountInput aria-label="Out" {...amount.out} />
      </td>
      <td className="py-1 pr-2">
        <AmountInput aria-label="In" {...amount.in} />
      </td>
      <td className="py-1 pr-2 text-center align-middle">
        {transaction.postings.length > 1 && (
          <button
            type="button"
            onClick={() => transaction.removePosting(posting)}
            className="text-ink-faint hover:text-negative-ink transition-colors"
            aria-label="Remove split"
            title="Remove split"
          >
            <X size={16} />
          </button>
        )}
      </td>
    </tr>
  );
});

interface SplitTransactionFormRowProps {
  transaction: Transaction;
  onSave: () => void;
  onCancel: () => void;
  onConvertToTransfer?: (accountId: string) => void;
  /** Focus the payee instead of the date */
  focusPayee?: boolean;
}

export const SplitTransactionFormRow = observer(function SplitTransactionFormRow({
  transaction,
  onSave,
  onCancel,
  onConvertToTransfer,
  focusPayee,
}: SplitTransactionFormRowProps) {
  const ledger = useLedger().ledger!;
  const dateInputRef = React.useRef<HTMLInputElement>(null);
  const payeeInputRef = React.useRef<HTMLInputElement>(null);

  const { handleKeyDown, handleCancel, handleSave } = useTransactionFormKeyboard({
    onSave,
    onCancel,
    validate: () => (transaction.date ? null : dateInputRef.current),
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: on mount only
  React.useLayoutEffect(() => {
    (focusPayee ? payeeInputRef : dateInputRef).current?.focus();
  }, []);

  const choosePayee = (choice: PayeeChoice | null) => {
    if (choice && "account" in choice) onConvertToTransfer?.(choice.account.id);
    else transaction.payee = choice?.payee ?? null;
  };

  return (
    <CellFields value>
      <tr className={cn(rowClasses, "border-t-2")} onKeyDown={handleKeyDown}>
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
        <td className="py-2 pr-2">
          <Combobox
            ref={payeeInputRef}
            aria-label="Payee"
            placeholder="Payee"
            noun="payee"
            options={payeeOptions(ledger, transaction.account?.id)}
            value={transaction.payee ? payeeOption(transaction.payee) : null}
            isNew={isNewPayee(ledger, transaction.payee)}
            onChange={choosePayee}
            onCreate={(name) => {
              transaction.payee = newPayee(ledger, name);
            }}
          />
        </td>
        {/* Category, note, out and in are per split */}
        <td colSpan={4} />
        <td className="pr-6 text-center">
          <FormActionButtons onSave={handleSave} onCancel={handleCancel} />
        </td>
      </tr>

      {transaction.postings.map((posting) => (
        <PostingRow
          key={posting.id}
          ledger={ledger}
          posting={posting}
          transaction={transaction}
          onKeyDown={handleKeyDown}
        />
      ))}

      <tr className={cn(rowClasses, "border-b-2")}>
        <td colSpan={8} className="py-1 pl-8 pr-2">
          <button
            type="button"
            onClick={() => transaction.addPosting()}
            className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
          >
            <Plus size={14} />
            Add Split
          </button>
        </td>
      </tr>
    </CellFields>
  );
});
