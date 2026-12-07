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
import type { Transfer } from "@/models/Transfer";
import { useLedger } from "@/utils/useLedger";
import {
  accountOption,
  type BudgetChoice,
  budgetOption,
  budgetOptions,
  type PayeeChoice,
  payeeOptions,
} from "./entryOptions";

interface TransferFormRowProps {
  transfer: Transfer;
  currentAccountId: string;
  onSave: () => void;
  onCancel: () => void;
  /** Choosing a payee in the account field turns the transfer into a transaction */
  onConvertToTransaction?: (payee: Payee) => void;
  /** Focus the account instead of the date, e.g. after a transaction became this transfer */
  focusAccount?: boolean;
}

const rowClasses = cn(rowStyles.formRow, "border-y-2");

export const TransferFormRow = observer(function TransferFormRow({
  transfer,
  currentAccountId,
  onSave,
  onCancel,
  onConvertToTransaction,
  focusAccount,
}: TransferFormRowProps) {
  const ledger = useLedger().ledger!;
  const currentAccount = ledger.accounts.find((a) => a.id === currentAccountId) ?? null;
  const isFromAccount = transfer.fromAccount?.id === currentAccountId;
  const otherAccount = isFromAccount ? transfer.toAccount : transfer.fromAccount;
  // Between a budget and a tracking account, money enters or leaves the budget: it needs a category
  const isCrossType =
    !!currentAccount && !!otherAccount && currentAccount.type !== otherAccount.type;

  const dateInputRef = React.useRef<HTMLInputElement>(null);
  const accountInputRef = React.useRef<HTMLInputElement>(null);
  const budgetInputRef = React.useRef<HTMLInputElement>(null);

  const { handleKeyDown, handleCancel, handleSave } = useTransactionFormKeyboard({
    onSave,
    onCancel,
    validate: () => {
      if (!transfer.date) return dateInputRef.current;
      if (!otherAccount) return accountInputRef.current;
      if (isCrossType && !transfer.budget) return budgetInputRef.current;
      return null;
    },
  });

  // A layout effect, so a Tab that converted the row moves on from the new row's field
  // biome-ignore lint/correctness/useExhaustiveDependencies: on mount only
  React.useLayoutEffect(() => {
    (focusAccount ? accountInputRef : dateInputRef).current?.focus();
  }, []);

  const chooseAccount = (choice: PayeeChoice | null) => {
    if (!choice) return;
    if ("payee" in choice) {
      onConvertToTransaction?.(choice.payee);
      return;
    }
    if (isFromAccount) transfer.toAccount = choice.account;
    else transfer.fromAccount = choice.account;
    if (choice.account.type === currentAccount?.type) transfer.budget = null;
  };

  // Seen from the current account: negative flows out of it, positive into it
  const signedAmount = isFromAccount ? -transfer.amount : transfer.amount;
  const amount = outInFields(signedAmount, (cents) => {
    transfer.amount = Math.abs(cents);
    if (!cents || !otherAccount) return;
    transfer.fromAccount = cents < 0 ? currentAccount : otherAccount;
    transfer.toAccount = cents < 0 ? otherAccount : currentAccount;
  });

  return (
    <CellFields value>
      <tr className={rowClasses} onKeyDown={handleKeyDown}>
        <td className="p-1 pl-8" />
        <td className="py-2 pr-2">
          <DatePicker
            ref={dateInputRef}
            aria-label="Date"
            className="tabular-nums"
            value={transfer.date}
            onChange={(date) => {
              transfer.date = date;
            }}
          />
        </td>
        <td className="pr-2">
          <Combobox
            ref={accountInputRef}
            aria-label="Account"
            placeholder="Account"
            options={payeeOptions(ledger, currentAccountId)}
            value={otherAccount ? accountOption(otherAccount) : null}
            onChange={chooseAccount}
          />
        </td>
        <td className="pr-2">
          {isCrossType ? (
            <Combobox
              ref={budgetInputRef}
              aria-label="Category"
              placeholder="Category"
              options={budgetOptions(ledger)}
              value={transfer.budget ? budgetOption(transfer.budget) : null}
              onChange={(choice: BudgetChoice) => {
                if (choice !== "split") transfer.budget = choice;
              }}
            />
          ) : (
            <div className="flex h-7 items-center px-2 text-sm italic text-ink-muted">Transfer</div>
          )}
        </td>
        <td className="pr-2">
          <Input
            aria-label="Note"
            value={transfer.note}
            onChange={(e) => {
              transfer.note = e.target.value;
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
    </CellFields>
  );
});
