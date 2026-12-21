import { MemoryStorage } from "@peanuts/sync";
import { Account } from "./Account";
import { Budget, type BudgetCategory } from "./Budget";
import { Ledger } from "./Ledger";
import { Payee } from "./Payee";
import { createLedger, importLedger, openSession } from "./session";
import { Transaction, TransactionPosting } from "./Transaction";

export const TODAY = "2026-12-09";

/** An empty ledger in memory, for tests */
export async function testLedger(options: { today?: string } = {}) {
  let today = options.today ?? TODAY;
  const storage = new MemoryStorage();
  const session = await openSession(storage, { today: () => today });
  const space = await createLedger(session, "Test");
  const ledger = new Ledger(session.client, space, { me: session.me.fingerprint, today });
  /** Moves the date for generating and showing occurrences */
  const setToday = (date: string) => {
    today = date;
    ledger.setToday(date);
  };
  return { ledger, session, space, storage, setToday };
}

export function addAccount(ledger: Ledger, name = "Checking", type: Account["type"] = "budget") {
  const account = new Account({ ledger, id: null });
  account.name = name;
  account.type = type;
  ledger.addAccount(account);
  return account;
}

export function addEnvelope(ledger: Ledger, name: string, group: BudgetCategory | null = null) {
  const budget = new Budget({ ledger, id: null });
  budget.name = name;
  budget.budgetCategory = group;
  ledger.addBudget(budget);
  return budget;
}

export function addPayee(ledger: Ledger, name: string, importNames: string[] = []) {
  const payee = new Payee({ ledger, id: null });
  payee.name = name;
  payee.importNames = importNames;
  ledger.addPayee(payee);
  return payee;
}

export function addTransaction(
  ledger: Ledger,
  account: Account,
  options: {
    date: Date;
    amount: number;
    payee?: Payee | null;
    budget?: Budget | null;
    importId?: string;
  }
) {
  const posting = new TransactionPosting({ ledger, id: null });
  posting.amount = options.amount;
  posting.budget = options.budget ?? null;
  const transaction = new Transaction({ ledger, id: null });
  transaction.account = account;
  transaction.date = options.date;
  transaction.payee = options.payee ?? null;
  transaction.importId = options.importId ?? null;
  transaction.postings = [posting];
  return ledger.add(transaction);
}

/** A ledger imported from a ledger file into memory */
export async function ledgerFromFile(file: unknown) {
  const storage = new MemoryStorage();
  const session = await openSession(storage);
  const space = await importLedger(session, file);
  const ledger = new Ledger(session.client, space, { me: session.me.fingerprint });
  return { ledger, session, space, storage };
}
