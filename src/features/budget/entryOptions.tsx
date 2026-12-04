import { ArrowDownToLine, Ban, Split } from "lucide-react";
import type { ComboboxOption } from "@/components/Combobox";
import type { Account } from "@/models/Account";
import type { Budget } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";
import type { Payee } from "@/models/Payee";

/** A category, "Split", or null for "No category" */
export type BudgetChoice = Budget | "split" | null;

/** A payee, or an account to transfer to/from */
export type PayeeChoice = { payee: Payee } | { account: Account };

const icon = "shrink-0";

export function budgetOption(budget: Budget): ComboboxOption<Budget> {
  if (budget.isToBeBudgeted) {
    return {
      id: budget.id,
      label: "Inflow",
      value: budget,
      icon: <ArrowDownToLine size={14} className={icon} />,
    };
  }
  return {
    id: budget.id,
    label: budget.name,
    value: budget,
    group: budget.budgetCategory?.name ?? "Uncategorized",
  };
}

/** Categories by group, after Inflow and the optional "Split" and "No category" */
export function budgetOptions(
  ledger: Ledger,
  {
    split = false,
    none = false,
    excludeBudgetId,
  }: { split?: boolean; none?: boolean; excludeBudgetId?: string } = {}
): ComboboxOption<BudgetChoice>[] {
  const options: ComboboxOption<BudgetChoice>[] = [];
  const inflow = ledger._budgets.find((b) => b.isToBeBudgeted);
  if (inflow) options.push(budgetOption(inflow));
  if (split) {
    options.push({
      id: "split",
      label: "Split",
      value: "split",
      icon: <Split size={14} className={icon} />,
    });
  }
  if (none) {
    options.push({
      id: "none",
      label: "No category",
      value: null,
      icon: <Ban size={14} className={icon} />,
    });
  }
  const listed = ledger._budgets.filter(
    (b) => !b.isToBeBudgeted && !b.isArchived && b.id !== excludeBudgetId
  );
  for (const category of ledger.budgetCategories) {
    for (const budget of listed) {
      if (budget.budgetCategory === category) options.push(budgetOption(budget));
    }
  }
  for (const budget of listed) {
    if (!budget.budgetCategory) options.push(budgetOption(budget));
  }
  return options;
}

export function payeeOption(payee: Payee): ComboboxOption<PayeeChoice> {
  return { id: `payee-${payee.id}`, label: payee.name, value: { payee }, group: "Payees" };
}

export function accountOption(account: Account): ComboboxOption<PayeeChoice> {
  return {
    id: `account-${account.id}`,
    label: account.name,
    value: { account },
    group: "Transfer to/from",
  };
}

/** Accounts to transfer to/from (all but `excludeAccountId`), then payees by name */
export function payeeOptions(
  ledger: Ledger,
  excludeAccountId?: string | null
): ComboboxOption<PayeeChoice>[] {
  return [
    ...ledger.accounts.filter((a) => !a.archived && a.id !== excludeAccountId).map(accountOption),
    ...ledger.payees
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(payeeOption),
  ];
}
