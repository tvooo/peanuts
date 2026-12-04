import { sameName } from "@/lib/rank";
import { Budget } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";
import { Payee } from "@/models/Payee";
import { Transaction } from "@/models/Transaction";
import type { Transfer } from "@/models/Transfer";

// Payees and categories typed into a form are created when the form is saved:
// until then they exist only in the form, outside the ledger.

export function newPayee(ledger: Ledger, name: string): Payee {
  const payee = new Payee({ ledger, id: null });
  payee.name = name;
  return payee;
}

export function newBudget(ledger: Ledger, name: string): Budget {
  const budget = new Budget({ ledger, id: null });
  budget.name = name;
  return budget;
}

export function isNewPayee(ledger: Ledger, payee: Payee | null): boolean {
  return !!payee && !ledger.payees.includes(payee);
}

export function isNewBudget(ledger: Ledger, budget: Budget | null): boolean {
  return !!budget && !ledger._budgets.includes(budget);
}

/** The ledger's payee for a new one: an existing payee of the same name, or the new one, added */
export function addPayee(ledger: Ledger, payee: Payee | null): Payee | null {
  if (!payee || !isNewPayee(ledger, payee)) return payee;
  const existing = ledger.payees.find((p) => sameName(p.name, payee.name));
  if (existing) return existing;
  ledger.payees.push(payee);
  return payee;
}

/** The ledger's category for a new one: an existing category of the same name, or the new one, added */
export function addBudget(ledger: Ledger, budget: Budget | null): Budget | null {
  if (!budget || !isNewBudget(ledger, budget)) return budget;
  const existing = ledger._budgets.find((b) => !b.isToBeBudgeted && sameName(b.name, budget.name));
  if (existing) return existing;
  ledger._budgets.push(budget);
  return budget;
}

/** Adds the new payees and categories a draft refers to; call in an action, before saving it */
export function addNewEntries(ledger: Ledger, draft: Transaction | Transfer) {
  if (draft instanceof Transaction) {
    draft.payee = addPayee(ledger, draft.payee);
    for (const posting of draft.postings) posting.budget = addBudget(ledger, posting.budget);
  } else {
    draft.budget = addBudget(ledger, draft.budget);
  }
}
