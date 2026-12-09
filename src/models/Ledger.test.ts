import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Account } from "./Account";
import { Budget, BudgetCategory } from "./Budget";
import { Ledger } from "./Ledger";
import { Payee } from "./Payee";
import { RecurringTemplate } from "./RecurringTemplate";
import { Transaction, TransactionPosting } from "./Transaction";

function addPayee(ledger: Ledger, name: string, importNames: string[] = []) {
  const payee = new Payee({ ledger, id: null });
  payee.name = name;
  payee.importNames = importNames;
  ledger.payees.push(payee);
  return payee;
}

function addTransaction(
  ledger: Ledger,
  account: Account,
  opts: { date: Date; amount: number; payee: Payee; budget?: Budget }
) {
  const posting = new TransactionPosting({ ledger, id: null });
  posting.amount = opts.amount;
  posting.budget = opts.budget ?? null;
  ledger.transactionPostings.push(posting);
  const transaction = new Transaction({ ledger, id: null });
  transaction.account = account;
  transaction.date = opts.date;
  transaction.payee = opts.payee;
  transaction.postings.push(posting);
  ledger.transactions.push(transaction);
  return transaction;
}

describe("mergePayees", () => {
  it("repoints usages, moves import aliases, and deletes the sources", () => {
    const ledger = new Ledger();
    const account = new Account({ ledger, id: null });
    ledger.accounts.push(account);
    const budget = new Budget({ ledger, id: null });
    ledger._budgets.push(budget);

    const target = addPayee(ledger, "Starbucks");
    const source1 = addPayee(ledger, "STARBUCKS 1234 BERLIN", ["STARBUCKS COFFEE 1234"]);
    const source2 = addPayee(ledger, "Starbucks Hbf");
    const other = addPayee(ledger, "REWE");

    const t1 = addTransaction(ledger, account, {
      date: new Date(2025, 0, 1),
      amount: -500,
      payee: source1,
      budget,
    });
    const t2 = addTransaction(ledger, account, {
      date: new Date(2025, 0, 2),
      amount: -300,
      payee: other,
    });
    const template = new RecurringTemplate({ ledger, id: null });
    template.payee = source2;
    ledger.recurringTemplates.push(template);

    ledger.mergePayees(target, [source1, source2]);

    expect(t1.payee).toBe(target);
    expect(t2.payee).toBe(other);
    expect(template.payee).toBe(target);
    expect(target.importNames).toEqual([
      "STARBUCKS 1234 BERLIN",
      "STARBUCKS COFFEE 1234",
      "Starbucks Hbf",
    ]);
    expect(ledger.payees).toEqual([target, other]);
    // The budget suggestion follows the merged transactions
    expect(ledger.getLastBudgetForPayee(target.id)).toBe(budget);
    expect(ledger.getLastBudgetForPayee(source1.id)).toBeUndefined();
  });

  it("ignores the target when included in the sources", () => {
    const ledger = new Ledger();
    const target = addPayee(ledger, "Starbucks");
    const source = addPayee(ledger, "Starbucks Hbf");

    ledger.mergePayees(target, [target, source]);

    expect(ledger.payees).toEqual([target]);
    expect(target.importNames).toEqual(["Starbucks Hbf"]);
  });
});

function setupBudgets() {
  const ledger = new Ledger();
  const inflow = new Budget({ ledger, id: null });
  inflow.isToBeBudgeted = true;
  const groceries = new Budget({ ledger, id: null });
  const rent = new Budget({ ledger, id: null });
  ledger.addBudget(inflow);
  ledger.addBudget(groceries);
  ledger.addBudget(rent);
  return { ledger, inflow, groceries, rent, month: new Date(2026, 11, 1) };
}

describe("moves", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 10));
  });
  afterEach(() => vi.useRealTimers());

  const summary = (ledger: Ledger) =>
    ledger.moves.map((m) => [m.from?.id, m.to?.id, m.amount, m.note]);

  it("assigns by moving the difference from To be budgeted", () => {
    const { ledger, inflow, groceries, month } = setupBudgets();
    ledger.setAssigned(groceries, month, 0);
    expect(ledger.moves).toHaveLength(0);
    ledger.setAssigned(groceries, new Date(2026, 11, 20), 5000);
    expect(summary(ledger)).toEqual([[inflow.id, groceries.id, 5000, ""]]);
    expect(ledger.moves[0].month).toEqual(month);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(5000);
    expect(ledger.budgetAvailableForMonth(inflow, month)).toBe(-5000);
    expect(ledger.budgetAssignedForMonth(inflow, month)).toBe(0);
  });

  it("adjusts the same day's move, and removes it when it nets to zero", () => {
    const { ledger, inflow, groceries, month } = setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    ledger.setAssigned(groceries, month, 4000);
    expect(summary(ledger)).toEqual([[inflow.id, groceries.id, 4000, ""]]);
    ledger.setAssigned(groceries, month, -1000);
    expect(summary(ledger)).toEqual([[groceries.id, inflow.id, 1000, ""]]);
    ledger.setAssigned(groceries, month, 0);
    expect(ledger.moves).toHaveLength(0);
  });

  it("adds a move for a change on another day", () => {
    const { ledger, inflow, groceries, month } = setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    vi.setSystemTime(new Date(2026, 11, 10, 10));
    ledger.setAssigned(groceries, month, 7000);
    expect(summary(ledger)).toEqual([
      [inflow.id, groceries.id, 5000, ""],
      [inflow.id, groceries.id, 2000, ""],
    ]);
    expect(ledger.movesFor(groceries, month).map((m) => m.amount)).toEqual([2000, 5000]);
  });

  it("leaves a move with a note alone", () => {
    const { ledger, inflow, groceries, month } = setupBudgets();
    ledger.moveAssigned(inflow, groceries, month, 5000, "Bonus");
    ledger.setAssigned(groceries, month, 6000);
    expect(summary(ledger)).toEqual([
      [inflow.id, groceries.id, 5000, "Bonus"],
      [inflow.id, groceries.id, 1000, ""],
    ]);
  });

  it("moves money between envelopes in one move", () => {
    const { ledger, inflow, groceries, rent, month } = setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    ledger.moveAssigned(groceries, rent, month, 2000);
    expect(summary(ledger)).toEqual([
      [inflow.id, groceries.id, 5000, ""],
      [groceries.id, rent.id, 2000, ""],
    ]);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(3000);
    expect(ledger.budgetAssignedForMonth(rent, month)).toBe(2000);
    expect(ledger.budgetAvailableForMonth(inflow, month)).toBe(-5000);
    expect(ledger.assignedForMonth(month)).toBe(5000);
  });

  it("goes the other way for a negative amount", () => {
    const { ledger, groceries, rent, month } = setupBudgets();
    ledger.moveAssigned(groceries, rent, month, -2000);
    expect(summary(ledger)).toEqual([[rent.id, groceries.id, 2000, ""]]);
  });

  it("counts for its month and rolls over", () => {
    const { ledger, groceries, month } = setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    const next = new Date(2027, 0, 1);
    expect(ledger.budgetAssignedForMonth(groceries, next)).toBe(0);
    expect(ledger.budgetAvailableForMonth(groceries, next)).toBe(5000);
    expect(ledger.assignedAfterMonth(new Date(2026, 10, 1))).toBe(5000);
  });

  it("can be removed and restored", () => {
    const { ledger, groceries, month } = setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    const [move] = ledger.moves;
    ledger.removeMove(move);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(0);
    ledger.restoreMove(move);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(5000);
  });
});

describe("categories in tracking accounts", () => {
  function setup() {
    const ledger = new Ledger();
    const checking = new Account({ ledger, id: null });
    const mortgage = new Account({ ledger, id: null });
    mortgage.type = "tracking";
    ledger.accounts.push(checking, mortgage);
    const budget = new Budget({ ledger, id: null });
    ledger._budgets.push(budget);
    return { ledger, checking, mortgage, budget, bank: addPayee(ledger, "Bank") };
  }

  it("are not needed, so a missing one is no issue", () => {
    const { ledger, checking, mortgage, bank } = setup();
    const repayment = addTransaction(ledger, mortgage, {
      date: new Date(2025, 0, 1),
      amount: 150000,
      payee: bank,
    });
    const fee = addTransaction(ledger, checking, {
      date: new Date(2025, 0, 1),
      amount: -500,
      payee: bank,
    });
    expect(repayment.hasMissingCategory).toBe(false);
    expect(repayment.isIncomplete).toBe(false);
    expect(mortgage.uncategorizedTransactionCount).toBe(0);
    expect(fee.hasMissingCategory).toBe(true);
  });

  it("are not remembered for the payee", () => {
    const { ledger, checking, mortgage, budget, bank } = setup();
    addTransaction(ledger, checking, {
      date: new Date(2025, 0, 1),
      amount: -500,
      payee: bank,
      budget,
    });
    addTransaction(ledger, mortgage, {
      date: new Date(2025, 0, 2),
      amount: 150000,
      payee: bank,
      budget: ledger.getInflowBudget() ?? new Budget({ ledger, id: null }),
    });
    ledger.buildPayeeBudgetMap();
    expect(ledger.getLastBudgetForPayee(bank.id)).toBe(budget);
  });
});

describe("moveBudget", () => {
  function setup() {
    const ledger = new Ledger();
    const fixed = new BudgetCategory({ ledger, id: null });
    const fun = new BudgetCategory({ ledger, id: null });
    ledger.budgetCategories.push(fixed, fun);
    const add = (name: string, category: BudgetCategory | null) => {
      const budget = new Budget({ ledger, id: null });
      budget.name = name;
      budget.budgetCategory = category;
      ledger._budgets.push(budget);
      return budget;
    };
    const rent = add("Rent", fixed);
    const power = add("Power", fixed);
    const games = add("Games", fun);
    const books = add("Books", fun);
    const names = (category: BudgetCategory | null) =>
      ledger.budgets.filter((b) => b.budgetCategory === category).map((b) => b.name);
    return { ledger, fixed, fun, rent, power, games, books, names };
  }

  it("reorders within a group", () => {
    const { ledger, fixed, rent, power, names } = setup();
    ledger.moveBudget(rent, { after: power });
    expect(names(fixed)).toEqual(["Power", "Rent"]);
    ledger.moveBudget(rent, { before: power });
    expect(names(fixed)).toEqual(["Rent", "Power"]);
  });

  it("changes nothing when dropped where it was", () => {
    const { ledger, rent, power } = setup();
    const version = ledger._version;
    ledger.moveBudget(rent, { before: power });
    ledger.moveBudget(power, { after: rent });
    expect(ledger._version).toBe(version);
  });

  it("joins the group of the budget it is placed next to", () => {
    const { ledger, fixed, fun, rent, books, names } = setup();
    ledger.moveBudget(books, { before: rent });
    expect(names(fixed)).toEqual(["Books", "Rent", "Power"]);
    expect(names(fun)).toEqual(["Games"]);
  });

  it("goes to the top of a group, or into an empty one", () => {
    const { ledger, fixed, fun, power, games, names } = setup();
    ledger.moveBudget(power, { firstIn: fun });
    expect(names(fun)).toEqual(["Power", "Games", "Books"]);
    const empty = new BudgetCategory({ ledger, id: null });
    ledger.moveBudget(games, { firstIn: empty });
    expect(names(empty)).toEqual(["Games"]);
    ledger.moveBudget(games, { firstIn: null });
    expect(games.budgetCategory).toBeNull();
    expect(names(fixed)).toEqual(["Rent"]);
  });
});
