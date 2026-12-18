import { MIN_HLC } from "@peanuts/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetCategory, INFLOW_ID } from "./Budget";
import { Ledger } from "./Ledger";
import { RecurringTemplate } from "./RecurringTemplate";
import { openSession } from "./session";
import { Transaction } from "./Transaction";
import { Transfer } from "./Transfer";
import { addAccount, addEnvelope, addPayee, addTransaction, TODAY, testLedger } from "./testLedger";

describe("records on cells", () => {
  it("shows what's written at once, and reads it back from storage", async () => {
    const { ledger, space, storage } = await testLedger();
    const account = addAccount(ledger, "Checking");
    const food = addEnvelope(ledger, "Food");
    const shop = addPayee(ledger, "Shop");
    const t = addTransaction(ledger, account, {
      date: new Date(2026, 11, 1),
      amount: -1250,
      payee: shop,
      budget: food,
    });
    expect(ledger.transactions).toEqual([t]);
    expect(account.balance).toBe(-1250);
    await ledger.settled();

    const session = await openSession(storage);
    const again = new Ledger(session.client, space);
    expect(again.name).toBe("Test");
    const [copy] = again.transactions;
    expect(copy?.id).toBe(t.id);
    expect(copy?.account?.name).toBe("Checking");
    expect(copy?.payee?.name).toBe("Shop");
    expect(copy?.postings.map((p) => [p.budget?.name, p.amount])).toEqual([["Food", -1250]]);
    expect(again.getInflowBudget()?.id).toBe(INFLOW_ID);
  });

  it("writes one action with one clock", async () => {
    const { ledger, session, space } = await testLedger();
    const account = addAccount(ledger);
    ledger.act(() => {
      account.change((a) => {
        a.name = "Giro";
      });
      addPayee(ledger, "Shop");
    });
    await ledger.settled();
    const clock = (record: string, field: string) =>
      session.client.replica.get({ space, record, field })?.hlc;
    const payee = ledger.payees[0]!;
    expect(clock(account.id, "name")).toBe(clock(payee.id, "created"));
  });

  it("writes only changed fields", async () => {
    const { ledger, session, space } = await testLedger();
    const account = addAccount(ledger);
    await ledger.settled();
    const before = session.client.replica.get({ space, record: account.id, field: "name" })?.hlc;
    account.change((a) => {
      a.archived = true;
    });
    await ledger.settled();
    expect(session.client.replica.get({ space, record: account.id, field: "name" })?.hlc).toBe(
      before
    );
    expect(session.client.replica.value({ space, record: account.id, field: "archived" })).toBe(
      true
    );
  });

  it("reads a link to a deleted record as null, and keeps the same objects on restore", async () => {
    const { ledger } = await testLedger();
    const account = addAccount(ledger);
    const food = addEnvelope(ledger, "Food");
    const t = addTransaction(ledger, account, {
      date: new Date(2026, 11, 1),
      amount: -500,
      budget: food,
    });
    ledger.remove(food);
    expect(t.postings[0]?.budget).toBeNull();
    expect(t.hasMissingCategory).toBe(true);
    ledger.restore(food);
    expect(ledger.getBudgetByID(food.id)).toBe(food);
    expect(t.postings[0]?.budget).toBe(food);
  });

  it("hides transactions and transfers whose account isn't live", async () => {
    const { ledger } = await testLedger();
    const checking = addAccount(ledger, "Checking");
    const savings = addAccount(ledger, "Savings");
    addTransaction(ledger, checking, { date: new Date(2026, 11, 1), amount: -500 });
    const transfer = new Transfer({ ledger, id: null });
    transfer.fromAccount = checking;
    transfer.toAccount = savings;
    transfer.amount = 100;
    transfer.date = new Date(2026, 11, 1);
    ledger.add(transfer);
    expect(savings.balance).toBe(100);
    ledger.remove(checking);
    expect(ledger.transactions).toEqual([]);
    expect(ledger.transfers).toEqual([]);
    expect(ledger.orphanCount).toBe(2);
    expect(savings.balance).toBe(0);
  });

  it("takes back what a failed write showed", async () => {
    const errors: unknown[] = [];
    const { session, space } = await testLedger();
    const ledger = new Ledger(session.client, space, { onError: (e) => errors.push(e) });
    const account = addAccount(ledger);
    await ledger.settled();
    account.change((a) => {
      a.name = "x".repeat(50000);
    });
    expect(account.name).toHaveLength(50000);
    await ledger.settled();
    expect(errors).toHaveLength(1);
    expect(account.name).toBe("Checking");
  });

  it("shows a ledger of a newer schema read-only", async () => {
    const { ledger, session, space } = await testLedger();
    expect(ledger.readOnly).toBe(false);
    await session.client.set([{ space, record: "ledger", field: "schema", value: 2 }]);
    expect(ledger.readOnly).toBe(true);
  });

  it("keeps an unsaved entry out of the figures until it's saved", async () => {
    const { ledger } = await testLedger();
    const account = addAccount(ledger);
    const blank = new Transaction({ ledger, id: null });
    blank.account = account;
    blank.date = new Date(2026, 11, 1);
    blank.addPosting();
    ledger.addUnsaved(blank);
    expect(ledger.transactionsAndBalancesForAccount(account)).toEqual([blank]);
    expect(ledger.transactions).toEqual([]);
    const edited = blank.clone();
    edited.postings[0]!.amount = -700;
    ledger.save(blank, edited);
    expect(ledger.unsaved.size).toBe(0);
    expect(ledger.transactions).toEqual([blank]);
    expect(account.balance).toBe(-700);
  });
});

describe("mergePayees", () => {
  it("repoints usages, moves import aliases, and deletes the sources", async () => {
    const { ledger } = await testLedger();
    const account = addAccount(ledger);
    const budget = addEnvelope(ledger, "Coffee");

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
    ledger.add(template);

    ledger.mergePayees(target, [source1, source2]);

    expect(t1.payee).toBe(target);
    expect(t2.payee).toBe(other);
    expect(template.payee).toBe(target);
    expect(target.importNames).toEqual([
      "STARBUCKS 1234 BERLIN",
      "STARBUCKS COFFEE 1234",
      "Starbucks Hbf",
    ]);
    expect(new Set(ledger.payees)).toEqual(new Set([target, other]));
    // The budget suggestion follows the merged transactions
    expect(ledger.getLastBudgetForPayee(target.id)).toBe(budget);
    expect(ledger.getLastBudgetForPayee(source1.id)).toBeUndefined();
  });

  it("ignores the target when included in the sources", async () => {
    const { ledger } = await testLedger();
    const target = addPayee(ledger, "Starbucks");
    const source = addPayee(ledger, "Starbucks Hbf");

    ledger.mergePayees(target, [target, source]);

    expect(ledger.payees).toEqual([target]);
    expect(target.importNames).toEqual(["Starbucks Hbf"]);
  });
});

async function setupBudgets() {
  const { ledger, session } = await testLedger();
  const inflow = ledger.getInflowBudget()!;
  const groceries = addEnvelope(ledger, "Groceries");
  const rent = addEnvelope(ledger, "Rent");
  return { ledger, session, inflow, groceries, rent, month: new Date(2026, 11, 1) };
}

describe("moves", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 10));
  });
  afterEach(() => vi.useRealTimers());

  const summary = (ledger: Ledger) =>
    ledger.moves.map((m) => [m.from?.id, m.to?.id, m.amount, m.note]);

  it("assigns by moving the difference from To be budgeted", async () => {
    const { ledger, inflow, groceries, month } = await setupBudgets();
    ledger.setAssigned(groceries, month, 0);
    expect(ledger.moves).toHaveLength(0);
    ledger.setAssigned(groceries, new Date(2026, 11, 20), 5000);
    expect(summary(ledger)).toEqual([[inflow.id, groceries.id, 5000, ""]]);
    expect(ledger.moves[0]!.month).toEqual(month);
    expect(ledger.moves[0]!.by).toBe(ledger.me);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(5000);
    expect(ledger.budgetAvailableForMonth(inflow, month)).toBe(-5000);
    expect(ledger.budgetAssignedForMonth(inflow, month)).toBe(0);
  });

  it("adjusts the same day's move, and removes it when it nets to zero", async () => {
    const { ledger, inflow, groceries, month } = await setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    ledger.setAssigned(groceries, month, 4000);
    expect(summary(ledger)).toEqual([[inflow.id, groceries.id, 4000, ""]]);
    ledger.setAssigned(groceries, month, -1000);
    expect(summary(ledger)).toEqual([[groceries.id, inflow.id, 1000, ""]]);
    ledger.setAssigned(groceries, month, 0);
    expect(ledger.moves).toHaveLength(0);
  });

  it("adds a move for a change on another day", async () => {
    const { ledger, inflow, groceries, month } = await setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    vi.setSystemTime(new Date(2026, 11, 10, 10));
    ledger.setAssigned(groceries, month, 7000);
    expect(summary(ledger)).toEqual([
      [inflow.id, groceries.id, 5000, ""],
      [inflow.id, groceries.id, 2000, ""],
    ]);
    expect(ledger.movesFor(groceries, month).map((m) => m.amount)).toEqual([2000, 5000]);
  });

  it("adds a move rather than change someone else's", async () => {
    const { ledger, session, groceries, month } = await setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    await ledger.settled();
    vi.setSystemTime(new Date(2026, 11, 9, 11));
    const other = new Ledger(session.client, ledger.space, { me: "f".repeat(32) });
    const theirs = other.getBudgetByID(groceries.id)!;
    other.setAssigned(theirs, month, 6000);
    expect(other.movesFor(theirs, month).map((m) => m.amount)).toEqual([1000, 5000]);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(5000);
    await other.settled();
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(6000);
  });

  it("leaves a move with a note alone", async () => {
    const { ledger, inflow, groceries, month } = await setupBudgets();
    ledger.moveAssigned(inflow, groceries, month, 5000, "Bonus");
    ledger.setAssigned(groceries, month, 6000);
    expect(summary(ledger)).toEqual([
      [inflow.id, groceries.id, 5000, "Bonus"],
      [inflow.id, groceries.id, 1000, ""],
    ]);
  });

  it("moves money between envelopes in one move", async () => {
    const { ledger, inflow, groceries, rent, month } = await setupBudgets();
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

  it("goes the other way for a negative amount", async () => {
    const { ledger, groceries, rent, month } = await setupBudgets();
    ledger.moveAssigned(groceries, rent, month, -2000);
    expect(summary(ledger)).toEqual([[rent.id, groceries.id, 2000, ""]]);
  });

  it("counts for its month and rolls over", async () => {
    const { ledger, groceries, month } = await setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    const next = new Date(2027, 0, 1);
    expect(ledger.budgetAssignedForMonth(groceries, next)).toBe(0);
    expect(ledger.budgetAvailableForMonth(groceries, next)).toBe(5000);
    expect(ledger.assignedAfterMonth(new Date(2026, 10, 1))).toBe(5000);
  });

  it("can be removed and restored", async () => {
    const { ledger, groceries, month } = await setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    const [move] = ledger.moves;
    ledger.removeMove(move!);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(0);
    ledger.restoreMove(move!);
    expect(ledger.budgetAssignedForMonth(groceries, month)).toBe(5000);
  });

  it("counts a side whose envelope is deleted as To Be Budgeted", async () => {
    const { ledger, inflow, groceries, month } = await setupBudgets();
    ledger.setAssigned(groceries, month, 5000);
    expect(ledger.budgetAvailableForMonth(inflow, month)).toBe(-5000);
    ledger.remove(groceries);
    expect(ledger.budgetAvailableForMonth(inflow, month)).toBe(0);
  });
});

describe("categories in tracking accounts", () => {
  async function setup() {
    const { ledger } = await testLedger();
    const checking = addAccount(ledger, "Checking");
    const mortgage = addAccount(ledger, "Mortgage", "tracking");
    const budget = addEnvelope(ledger, "Fees");
    return { ledger, checking, mortgage, budget, bank: addPayee(ledger, "Bank") };
  }

  it("are not needed, so a missing one is no issue", async () => {
    const { ledger, checking, mortgage, bank } = await setup();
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

  it("are not remembered for the payee", async () => {
    const { ledger, checking, mortgage, budget, bank } = await setup();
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
      budget: ledger.getInflowBudget(),
    });
    expect(ledger.getLastBudgetForPayee(bank.id)).toBe(budget);
  });
});

describe("moveBudget", () => {
  async function setup() {
    const { ledger } = await testLedger();
    const group = (name: string) => {
      const category = new BudgetCategory({ ledger, id: null });
      category.name = name;
      ledger.addBudgetCategory(category);
      return category;
    };
    const fixed = group("Fixed");
    const fun = group("Fun");
    const rent = addEnvelope(ledger, "Rent", fixed);
    const power = addEnvelope(ledger, "Power", fixed);
    const games = addEnvelope(ledger, "Games", fun);
    const books = addEnvelope(ledger, "Books", fun);
    const names = (category: BudgetCategory | null) =>
      ledger.budgets.filter((b) => b.budgetCategory === category).map((b) => b.name);
    return { ledger, group, fixed, fun, rent, power, games, books, names };
  }

  it("reorders within a group", async () => {
    const { ledger, fixed, rent, power, names } = await setup();
    ledger.moveBudget(rent, { after: power });
    expect(names(fixed)).toEqual(["Power", "Rent"]);
    ledger.moveBudget(rent, { before: power });
    expect(names(fixed)).toEqual(["Rent", "Power"]);
  });

  it("changes nothing when dropped where it was", async () => {
    const { ledger, rent, power } = await setup();
    const version = ledger._version;
    ledger.moveBudget(rent, { before: power });
    ledger.moveBudget(power, { after: rent });
    expect(ledger._version).toBe(version);
  });

  it("joins the group of the budget it is placed next to", async () => {
    const { ledger, fixed, fun, rent, books, names } = await setup();
    ledger.moveBudget(books, { before: rent });
    expect(names(fixed)).toEqual(["Books", "Rent", "Power"]);
    expect(names(fun)).toEqual(["Games"]);
  });

  it("goes to the top or end of a group, or into an empty one", async () => {
    const { ledger, group, fixed, fun, rent, power, games, names } = await setup();
    ledger.moveBudget(power, { firstIn: fun });
    expect(names(fun)).toEqual(["Power", "Games", "Books"]);
    ledger.moveBudget(rent, { lastIn: fun });
    expect(names(fun)).toEqual(["Power", "Games", "Books", "Rent"]);
    const empty = group("Empty");
    ledger.moveBudget(games, { firstIn: empty });
    expect(names(empty)).toEqual(["Games"]);
    ledger.moveBudget(games, { firstIn: null });
    expect(games.budgetCategory).toBeNull();
    expect(names(fixed)).toEqual([]);
  });

  it("leaves envelopes of a deleted group ungrouped, until it is restored", async () => {
    const { ledger, fixed, rent, names } = await setup();
    ledger.removeBudgetCategory(fixed);
    expect(rent.budgetCategory).toBeNull();
    expect(names(null)).toEqual(["Rent", "Power"]);
    ledger.restoreBudgetCategory(fixed);
    expect(names(fixed)).toEqual(["Rent", "Power"]);
  });

  it("reorders groups", async () => {
    const { ledger, group, fixed, fun } = await setup();
    const savings = group("Savings");
    const order = () => ledger.budgetCategories.map((c) => c.name);
    ledger.moveBudgetCategory(savings, { before: fixed });
    expect(order()).toEqual(["Savings", "Fixed", "Fun"]);
    ledger.moveBudgetCategory(savings, { after: fun });
    expect(order()).toEqual(["Fixed", "Fun", "Savings"]);
    const version = ledger._version;
    ledger.moveBudgetCategory(fun, { before: savings });
    ledger.moveBudgetCategory(fun, { after: fixed });
    expect(ledger._version).toBe(version);
  });
});

describe("repeats", () => {
  const rule = {
    every: 1,
    unit: "month" as const,
    weekdays: null,
    day: 15,
    start: "2026-10-15",
    end: null,
  };

  async function setup() {
    const { ledger, session, setToday } = await testLedger();
    const account = addAccount(ledger);
    const rent = addEnvelope(ledger, "Rent");
    const template = new RecurringTemplate({ ledger, id: null });
    template.rule = rule;
    template.account = account;
    template.budget = rent;
    template.amount = -90000;
    ledger.add(template);
    await ledger.settled();
    await session.client.generate();
    return { ledger, session, setToday, account, rent, template };
  }

  const dates = (ledger: Ledger) =>
    ledger.transactions.map((t) => t.occurrence).sort((a, b) => (a! < b! ? -1 : 1));

  it("generates every missed date and one upcoming, with the minimal clock", async () => {
    const { ledger, session } = await setup();
    expect(dates(ledger)).toEqual(["2026-10-15", "2026-11-15", "2026-12-15"]);
    const t = ledger.transactions[0]!;
    expect(t.amount).toBe(-90000);
    expect(t.postings[0]?.budget?.name).toBe("Rent");
    expect(t.touched).toBe(false);
    expect(
      session.client.replica.get({ space: ledger.space, record: t.id, field: "date" })?.hlc
    ).toBe(MIN_HLC);
    expect(await session.client.generate()).toEqual([]);
  });

  it("never generates a deleted or edited occurrence again", async () => {
    const { ledger, session } = await setup();
    const [first, second] = [...ledger.transactions].sort((a, b) =>
      a.occurrence! < b.occurrence! ? -1 : 1
    );
    ledger.remove(first!);
    second!.setStatus("cleared");
    await ledger.settled();
    expect(await session.client.generate()).toEqual([]);
    expect(dates(ledger)).toEqual(["2026-11-15", "2026-12-15"]);
    expect(second!.touched).toBe(true);
  });

  it("hides an older rule's untouched occurrences, and shows one upcoming", async () => {
    const { ledger, session, template } = await setup();
    template.change((r) => {
      r.rule = { ...rule, day: 20, start: TODAY };
    });
    await ledger.settled();
    await session.client.generate();
    // The 15th was generated under the old rule; the 20th replaces it
    expect(dates(ledger)).toEqual(["2026-10-15", "2026-11-15", "2026-12-20"]);
    expect(ledger.hiddenOccurrences.size).toBe(1);
  });

  it("shows the earlier of two untouched upcoming occurrences until it's due", async () => {
    const { ledger, session, setToday } = await setup();
    setToday("2026-12-16");
    await session.client.generate();
    expect(dates(ledger)).toContain("2027-01-15");
    expect(dates(ledger)).toHaveLength(4);
    setToday("2026-12-09");
    expect(dates(ledger)).toEqual(["2026-10-15", "2026-11-15", "2026-12-15"]);
  });

  it("deletes untouched upcoming occurrences with the template", async () => {
    const { ledger, template } = await setup();
    ledger.deleteTemplate(template);
    expect(dates(ledger)).toEqual(["2026-10-15", "2026-11-15"]);
    expect(ledger.transactions.every((t) => t.recurringTemplateId === template.id)).toBe(true);
  });

  it("deletes, with the template, untouched occurrences an older rule made", async () => {
    const { ledger, session, setToday, template } = await setup();
    template.change((r) => {
      r.rule = { ...rule, day: 20, start: TODAY };
    });
    await ledger.settled();
    await session.client.generate();
    setToday("2026-12-16");
    // The 15th, made under the old rule, is due but hidden
    expect(dates(ledger)).toEqual(["2026-10-15", "2026-11-15", "2026-12-20"]);
    expect(ledger.hiddenOccurrences.size).toBe(1);
    ledger.deleteTemplate(template);
    expect(dates(ledger)).toEqual(["2026-10-15", "2026-11-15"]);
    expect(ledger.hiddenOccurrences.size).toBe(0);
    expect(ledger.orphanCount).toBe(0);
  });

  it("converts a transaction into the first occurrence of a template", async () => {
    const { ledger, session } = await testLedger();
    const account = addAccount(ledger);
    const gym = addPayee(ledger, "Gym");
    const t = addTransaction(ledger, account, {
      date: new Date(2026, 10, 3),
      amount: -3000,
      payee: gym,
    });
    const template = ledger.convertToTemplate(t, {
      every: 1,
      unit: "month",
      weekdays: null,
      day: null,
      end: null,
    });
    expect(template.id).toMatch(/^r_/);
    expect(template.rule?.start).toBe("2026-11-03");
    expect(template.amount).toBe(-3000);
    expect(template.payee).toBe(gym);
    expect(t.recurringTemplateId).toBe(template.id);
    expect(t.occurrence).toBe("2026-11-03");
    await ledger.settled();
    await session.client.generate();
    expect(dates(ledger)).toEqual(["2026-11-03", "2026-12-03", "2027-01-03"]);
  });
});
