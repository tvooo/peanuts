import { endOfMonth, isBefore, isSameMonth } from "date-fns";
import { action, computed, observable } from "mobx";
import { Account } from "@/models/Account";
import { Budget, BudgetCategory } from "@/models/Budget";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import type { Amount, Balance } from "@/utils/types";
import { Assignment } from "./Assignment";
import type { BalanceAssertion } from "./BalanceAssertion";
import { Goal } from "./Goal";
import { CURRENT_VERSION, migrateLedger } from "./migrations";
import { Payee } from "./Payee";
import { RecurringTemplate } from "./RecurringTemplate";
import { Transfer } from "./Transfer";

/** An amount that counts towards a budget's activity; see `Ledger.budgetEffects` */
export interface BudgetEffect {
  date: Date;
  budget: Budget;
  amount: Amount;
  /** The payee, or for a transfer the tracking account */
  label: string;
  note: string;
}

/** Where a moved budget goes. The order of `_budgets` is the order within each group. */
export type BudgetPlace =
  | { before: Budget }
  | { after: Budget }
  | { firstIn: BudgetCategory | null };

export class Ledger {
  @observable
  accessor isDirty = false;

  /** Version counter for change detection - incremented on every mutation */
  @observable
  accessor _version = 0;

  lastSavedSnapshot: string = "";

  accounts: Account[] = [];

  @observable
  accessor _budgets: Budget[] = [];

  @observable
  accessor payees: Payee[] = [];

  @observable
  accessor transactions: Transaction[] = [];

  @observable
  accessor recurringTemplates: RecurringTemplate[] = [];

  @observable
  accessor assignments: Assignment[] = [];

  balanceAssertions: BalanceAssertion[] = [];

  @observable
  accessor transactionPostings: TransactionPosting[] = [];

  @observable
  accessor transfers: Transfer[] = [];

  @observable
  accessor goals: Goal[] = [];

  source: string = "";
  name: string = "";
  fileName: string = "";
  currency: string = "EUR";
  currencyFormat = "{amount} {code}";

  @observable
  accessor budgetCategories: BudgetCategory[] = [];

  /** Maps payee ID to the last used budget for that payee (not persisted) */
  payeeBudgetMap: Map<string, Budget> = new Map();

  /** Cache for budget calculations - invalidated on version change */
  private _budgetCacheVersion = -1;
  private _budgetValuesCache: Map<
    string,
    Map<string, { available: Balance; activity: Balance; assigned: Balance }>
  > = new Map();

  /** Cache for account balance calculations - invalidated on version change */
  private _accountBalanceCacheVersion = -1;
  private _accountBalanceCache: Map<string, Balance> = new Map();

  /** Cache for cleared account balance calculations - invalidated on version change */
  private _clearedAccountBalanceCacheVersion = -1;
  private _clearedAccountBalanceCache: Map<string, Balance> = new Map();

  /** Temporary lookup maps used during deserialization for O(1) lookups */
  private _accountsById?: Map<string, Account>;
  private _payeesById?: Map<string, Payee>;
  private _budgetsById?: Map<string, Budget>;
  private _postingsById?: Map<string, TransactionPosting>;
  private _budgetCategoriesById?: Map<string, BudgetCategory>;

  /** O(1) account lookup during deserialization */
  getAccountByIdFast(id: string): Account | undefined {
    return this._accountsById?.get(id) ?? this.accounts.find((a) => a.id === id);
  }

  /** O(1) payee lookup during deserialization */
  getPayeeByIdFast(id: string): Payee | undefined {
    return this._payeesById?.get(id) ?? this.payees.find((p) => p.id === id);
  }

  /** O(1) budget lookup during deserialization */
  getBudgetByIdFast(id: string): Budget | undefined {
    return this._budgetsById?.get(id) ?? this._budgets.find((b) => b.id === id);
  }

  /** O(1) posting lookup during deserialization */
  getPostingByIdFast(id: string): TransactionPosting | undefined {
    return this._postingsById?.get(id) ?? this.transactionPostings.find((p) => p.id === id);
  }

  /** O(1) budget category lookup during deserialization */
  getBudgetCategoryByIdFast(id: string): BudgetCategory | undefined {
    return this._budgetCategoriesById?.get(id) ?? this.budgetCategories.find((c) => c.id === id);
  }

  static async fromJSON(json: string): Promise<Ledger> {
    const ledger = new Ledger();
    ledger.source = json;

    const collections = migrateLedger(JSON.parse(json));

    ledger.name = collections.name || "Untitled Ledger";

    // Phase 1: Parse entities that have no dependencies
    collections.accounts.forEach((a: any) => {
      ledger.accounts.push(Account.fromJSON(a, ledger));
    });
    // Build lookup map for O(1) access
    ledger._accountsById = new Map(ledger.accounts.map((a) => [a.id, a]));

    collections.payees.forEach((a: any) => {
      ledger.payees.push(Payee.fromJSON(a, ledger));
    });
    ledger._payeesById = new Map(ledger.payees.map((p) => [p.id, p]));

    collections.budget_categories.forEach((b: any) => {
      ledger.budgetCategories.push(BudgetCategory.fromJSON(b, ledger));
    });
    ledger._budgetCategoriesById = new Map(ledger.budgetCategories.map((c) => [c.id, c]));

    collections.budgets.forEach((b: any) => {
      ledger._budgets.push(Budget.fromJSON(b, ledger));
    });
    ledger._budgetsById = new Map(ledger._budgets.map((b) => [b.id, b]));

    // Phase 2: Parse entities that depend on budgets
    collections.transaction_postings.forEach((p: any) => {
      ledger.transactionPostings.push(TransactionPosting.fromJSON(p, ledger));
    });
    ledger._postingsById = new Map(ledger.transactionPostings.map((p) => [p.id, p]));

    // Phase 3: Parse entities that depend on accounts, payees, postings
    collections.transactions.forEach((t: any) => {
      ledger.transactions.push(Transaction.fromJSON(t, ledger));
    });

    if (collections.recurring_templates) {
      collections.recurring_templates.forEach((t: any) => {
        ledger.recurringTemplates.push(RecurringTemplate.fromJSON(t, ledger));
      });
    }

    collections.assignments.forEach((t: any) => {
      ledger.assignments.push(Assignment.fromJSON(t, ledger));
    });

    collections.transfers.forEach((t: any) => {
      ledger.transfers.push(Transfer.fromJSON(t, ledger));
    });

    // Parse goals (depends on budgets)
    if (collections.goals) {
      collections.goals.forEach((g: any) => {
        ledger.goals.push(Goal.fromJSON(g, ledger));
      });
    }

    // Clear temporary lookup maps to free memory
    ledger._accountsById = undefined;
    ledger._payeesById = undefined;
    ledger._budgetsById = undefined;
    ledger._postingsById = undefined;
    ledger._budgetCategoriesById = undefined;

    // Build payee -> budget map from transactions (sorted by date so most recent wins)
    ledger.buildPayeeBudgetMap();

    return ledger;
  }

  toJSON() {
    return {
      version: CURRENT_VERSION,
      name: this.name,
      accounts: this.accounts.map((a) => a.toJSON()),
      budget_categories: this.budgetCategories.map((a) => a.toJSON()),
      budgets: this._budgets.map((a) => a.toJSON()),
      payees: this.payees.map((a) => a.toJSON()),
      transactions: this.transactions.map((a) => a.toJSON()),
      transaction_postings: this.transactionPostings.map((a) => a.toJSON()),
      recurring_templates: this.recurringTemplates.map((a) => a.toJSON()),
      assignments: this.assignments.map((a) => a.toJSON()),
      transfers: this.transfers.map((a) => a.toJSON()),
      goals: this.goals.map((g) => g.toJSON()),
    };
  }

  getAccount(name: string): Account | undefined {
    return this.accounts.find((a) => a.name === name);
  }

  getBudget(name: string): Budget | undefined {
    return this._budgets.find((a) => a.name === name);
  }

  getBudgetByID(id: string): Budget | undefined {
    return this._budgets.find((a) => a.id === id);
  }

  getBudgetCategoryByID(id: string): BudgetCategory | undefined {
    return this.budgetCategories.find((a) => a.id === id);
  }

  getInflowBudget(): Budget | undefined {
    return this._budgets.find((a) => a.isToBeBudgeted);
  }

  getPayeeByID(id: string): Payee | undefined {
    return this.payees.find((a) => a.id === id);
  }

  @action
  addBudget(budget: Budget) {
    this._budgets.push(budget);
    this.incrementVersion();
  }

  assignmentFor(budget: Budget, month: Date): Assignment | undefined {
    return this.assignments.find(
      (a) => a.budget === budget && a.date && isSameMonth(a.date, month)
    );
  }

  /** Sets what is assigned to `budget` in `month`, creating the assignment when needed */
  @action
  setAssigned(budget: Budget, month: Date, amount: Amount) {
    const existing = this.assignmentFor(budget, month);
    if (existing) {
      if (existing.amount !== amount) existing.setAmount(amount);
      return;
    }
    if (amount === 0) return;
    const assignment = new Assignment({ ledger: this, id: null });
    assignment.budget = budget;
    assignment.date = month;
    assignment.amount = amount;
    this.assignments.push(assignment);
    this.incrementVersion();
  }

  /** Moves `amount` of what is assigned in `month` from one budget to another */
  @action
  moveAssigned(from: Budget, to: Budget, month: Date, amount: Amount) {
    this.setAssigned(from, month, (this.assignmentFor(from, month)?.amount ?? 0) - amount);
    this.setAssigned(to, month, (this.assignmentFor(to, month)?.amount ?? 0) + amount);
  }

  /** Moves `budget` next to another one, joining its group, or to the top of a group */
  @action
  moveBudget(budget: Budget, place: BudgetPlace) {
    const next = "before" in place ? place.before : "after" in place ? place.after : null;
    if (next === budget) return;
    const list = this._budgets;
    const from = list.indexOf(budget);
    const fromGroup = budget.budgetCategory;
    list.splice(from, 1);
    const group = next ? next.budgetCategory : "firstIn" in place ? place.firstIn : null;
    const at = next
      ? list.indexOf(next) + ("after" in place ? 1 : 0)
      : list.findIndex((b) => !b.isToBeBudgeted && b.budgetCategory === group);
    list.splice(at === -1 ? list.length : at, 0, budget);
    budget.budgetCategory = group;
    // Dropped where it was: nothing to save
    if (list.indexOf(budget) !== from || group !== fromGroup) this.incrementVersion();
  }

  @action
  addBudgetCategory(category: BudgetCategory) {
    this.budgetCategories.push(category);
    this.incrementVersion();
  }

  @action
  removeBudgetCategory(category: BudgetCategory) {
    // Unassign all budgets from this category
    for (const budget of this._budgets) {
      if (budget.budgetCategory === category) {
        budget.budgetCategory = null;
      }
    }
    const index = this.budgetCategories.indexOf(category);
    if (index !== -1) {
      this.budgetCategories.splice(index, 1);
    }
    this.incrementVersion();
  }

  /**
   * Merge payees into `target`: their transactions and recurring templates
   * are repointed, their names and import aliases become import aliases of
   * the target (so future imports match it), and they are deleted.
   */
  @action
  mergePayees(target: Payee, sources: Payee[]) {
    const sourceIds = new Set(sources.filter((p) => p.id !== target.id).map((p) => p.id));
    if (sourceIds.size === 0) return;

    for (const transaction of this.transactions) {
      if (transaction.payee && sourceIds.has(transaction.payee.id)) {
        transaction.payee = target;
      }
    }
    for (const template of this.recurringTemplates) {
      if (template.payee && sourceIds.has(template.payee.id)) {
        template.payee = target;
      }
    }
    for (const source of sources) {
      if (!sourceIds.has(source.id)) continue;
      target.addImportName(source.name);
      for (const name of source.importNames) {
        target.addImportName(name);
      }
    }
    this.payees = this.payees.filter((p) => !sourceIds.has(p.id));
    this.buildPayeeBudgetMap();
    this.incrementVersion();
  }

  @action
  incrementVersion() {
    this._version++;
  }

  @action
  markClean() {
    this.isDirty = false;
  }

  @action
  markDirty() {
    this.isDirty = true;
    this.incrementVersion();
  }

  @action
  deleteTransaction(transaction: Transaction) {
    // Remove associated postings
    transaction.postings.forEach((posting) => {
      const postingIndex = this.transactionPostings.findIndex((p) => p.id === posting.id);
      if (postingIndex !== -1) {
        this.transactionPostings.splice(postingIndex, 1);
      }
    });
    // Remove transaction
    const transactionIndex = this.transactions.findIndex((t) => t.id === transaction.id);
    if (transactionIndex !== -1) {
      this.transactions.splice(transactionIndex, 1);
    }
    this.incrementVersion();
  }

  @action
  deleteTransfer(transfer: Transfer) {
    const transferIndex = this.transfers.findIndex((t) => t.id === transfer.id);
    if (transferIndex !== -1) {
      this.transfers.splice(transferIndex, 1);
    }
    this.incrementVersion();
  }

  /**
   * Returns transactions up to and including the given month, excluding tracking accounts.
   */
  budgetTransactionsThroughMonth(date: Date): Transaction[] {
    return this.transactions
      .filter((t) => isBefore(t.date!, endOfMonth(date)))
      .filter((t) => t.account?.type !== "tracking");
  }

  /**
   * Returns transactions in the given month, excluding tracking accounts.
   */
  budgetTransactionsInMonth(date: Date): Transaction[] {
    return this.transactions
      .filter((t) => isSameMonth(t.date!, date))
      .filter((t) => t.account?.type !== "tracking");
  }

  @computed
  get budgets(): Budget[] {
    return this._budgets.filter((b) => !b.isToBeBudgeted);
  }

  @computed
  get activeBudgets(): Budget[] {
    return this._budgets.filter((b) => !b.isToBeBudgeted && !b.isArchived);
  }

  @computed
  get archivedBudgets(): Budget[] {
    return this._budgets.filter((b) => !b.isToBeBudgeted && b.isArchived);
  }

  @computed
  get favoritedBudgets(): Budget[] {
    return this.activeBudgets.filter((b) => b.isFavorited);
  }

  /**
   * Returns active savings goals (available type, non-archived).
   */
  @computed
  get savingsGoals(): Goal[] {
    return this.goals.filter(
      (g) => g.type === "available" && !g.isArchived && !g.budget?.isArchived
    );
  }

  /**
   * Compute all account balances in a single pass.
   * Returns a Map from account ID to balance.
   */
  getAllAccountBalances(): Map<string, Balance> {
    // Check cache validity
    if (this._accountBalanceCacheVersion === this._version) {
      return this._accountBalanceCache;
    }

    // Clear and recompute
    const result = new Map<string, Balance>();

    // Initialize all accounts to 0
    for (const account of this.accounts) {
      result.set(account.id, 0);
    }

    // Single pass through transactions
    for (const t of this.transactions) {
      if (t.isFuture || !t.account) continue;
      const current = result.get(t.account.id) ?? 0;
      result.set(t.account.id, current + t.amount);
    }

    // Single pass through transfers
    for (const t of this.transfers) {
      if (t.isFuture) continue;

      if (t.fromAccount) {
        const current = result.get(t.fromAccount.id) ?? 0;
        result.set(t.fromAccount.id, current - t.amount);
      }
      if (t.toAccount) {
        const current = result.get(t.toAccount.id) ?? 0;
        result.set(t.toAccount.id, current + t.amount);
      }
    }

    // Cache the result
    this._accountBalanceCache = result;
    this._accountBalanceCacheVersion = this._version;

    return result;
  }

  /**
   * Get the balance for a specific account using cached computation.
   */
  getAccountBalance(account: Account): Balance {
    return this.getAllAccountBalances().get(account.id) ?? 0;
  }

  /**
   * Compute all cleared account balances in a single pass.
   * Returns a Map from account ID to cleared balance.
   * Only includes transactions/transfers with status "cleared".
   */
  getAllClearedAccountBalances(): Map<string, Balance> {
    // Check cache validity
    if (this._clearedAccountBalanceCacheVersion === this._version) {
      return this._clearedAccountBalanceCache;
    }

    // Clear and recompute
    const result = new Map<string, Balance>();

    // Initialize all accounts to 0
    for (const account of this.accounts) {
      result.set(account.id, 0);
    }

    // Single pass through transactions - only cleared ones
    for (const t of this.transactions) {
      if (t.isFuture || !t.account || t.status !== "cleared") continue;
      const current = result.get(t.account.id) ?? 0;
      result.set(t.account.id, current + t.amount);
    }

    // Single pass through transfers - check status for each side
    for (const t of this.transfers) {
      if (t.isFuture) continue;

      // For fromAccount, check fromStatus
      if (t.fromAccount && t.fromStatus === "cleared") {
        const current = result.get(t.fromAccount.id) ?? 0;
        result.set(t.fromAccount.id, current - t.amount);
      }
      // For toAccount, check toStatus
      if (t.toAccount && t.toStatus === "cleared") {
        const current = result.get(t.toAccount.id) ?? 0;
        result.set(t.toAccount.id, current + t.amount);
      }
    }

    // Cache the result
    this._clearedAccountBalanceCache = result;
    this._clearedAccountBalanceCacheVersion = this._version;

    return result;
  }

  /**
   * Get the cleared balance for a specific account using cached computation.
   */
  getClearedAccountBalance(account: Account): Balance {
    return this.getAllClearedAccountBalances().get(account.id) ?? 0;
  }

  transactionsForAccount(account: Account) {
    return this.transactions.filter((tr) => tr.account === account);
  }

  transactionsAndBalancesForAccount(account: Account) {
    return [
      ...this.transactions.filter((tr) => tr.account === account),
      ...this.balanceAssertions.filter((tr) => tr.account === account),
      ...this.transfers.filter((tr) => tr.fromAccount === account || tr.toAccount === account),
    ];
  }

  activityForMonth(date: Date): Balance {
    const activity = this.transactions
      // Include transactions up to end of month, but exclude future (after today)
      .filter((t) => isBefore(t.date!, endOfMonth(date)) && !t.isFuture)
      // Exclude tracking accounts from budget calculations
      .filter((t) => t.account?.type !== "tracking")
      .reduce((sum, t) => sum + t.amount, 0);

    return activity;
  }

  assignedForMonth(date: Date): Balance {
    return this.assignments
      .filter((t) => isSameMonth(t.date!, date))
      .reduce((sum, t) => sum + t.amount, 0);
  }

  /**
   * Returns total assigned amount for months after the given month.
   */
  assignedAfterMonth(date: Date): Balance {
    const endOfGivenMonth = endOfMonth(date);
    return this.assignments
      .filter((t) => t.date! > endOfGivenMonth)
      .reduce((sum, t) => sum + t.amount, 0);
  }

  /**
   * Money left to assign in a month: what "To be budgeted" holds, less what later months
   * have assigned beyond their own income.
   */
  availableToBudget(date: Date): Balance {
    const inflowBudget = this.getInflowBudget();
    if (!inflowBudget) return 0;
    const futureNet = this.inflowAfterMonth(date) - this.assignedAfterMonth(date);
    return this.budgetAvailableForMonth(inflowBudget, date) - Math.max(0, -futureNet);
  }

  /**
   * Returns total inflow (income) for months after the given month.
   * This is activity on the "To Be Budgeted" budget after the given month.
   */
  inflowAfterMonth(date: Date): Balance {
    const endOfGivenMonth = endOfMonth(date);
    let total = 0;
    for (const effect of this.budgetEffects()) {
      if (effect.budget.isToBeBudgeted && effect.date > endOfGivenMonth) total += effect.amount;
    }
    return total;
  }

  /**
   * Every amount that counts as activity of a budget, up to today: postings in
   * budget accounts, and transfers between a budget and a tracking account
   * (to the transfer's budget, or "To be budgeted").
   */
  *budgetEffects(): Generator<BudgetEffect> {
    for (const t of this.transactions) {
      if (t.isFuture || t.account?.type === "tracking" || !t.date) continue;
      for (const p of t.postings) {
        if (!p.budget) continue;
        yield {
          date: t.date,
          budget: p.budget,
          amount: p.amount,
          label: t.payee?.name ?? "",
          note: p.note,
        };
      }
    }

    const toBeBudgeted = this.getInflowBudget();
    for (const t of this.transfers) {
      if (t.isFuture || !t.date) continue;
      if (t.toAccount?.type === t.fromAccount?.type) continue;
      const budget = t.budget ?? toBeBudgeted;
      if (!budget) continue;
      const intoBudget = t.toAccount?.type === "budget";
      yield {
        date: t.date,
        budget,
        amount: intoBudget ? t.amount : -t.amount,
        label: (intoBudget ? t.fromAccount : t.toAccount)?.name ?? "",
        note: t.note,
      };
    }
  }

  /**
   * Get the month key for caching
   */
  private getMonthKey(date: Date): string {
    return `${date.getFullYear()}-${date.getMonth()}`;
  }

  /**
   * Compute all budget values for a month in a single pass.
   * Returns a Map from budget ID to { available, activity, assigned }
   */
  getAllBudgetValuesForMonth(
    date: Date
  ): Map<string, { available: Balance; activity: Balance; assigned: Balance }> {
    const monthKey = this.getMonthKey(date);

    // Check cache validity
    if (this._budgetCacheVersion === this._version) {
      const cached = this._budgetValuesCache.get(monthKey);
      if (cached) {
        return cached;
      }
    } else {
      // Version changed, clear entire cache
      this._budgetValuesCache.clear();
      this._budgetCacheVersion = this._version;
    }

    const endOfMonthDate = endOfMonth(date);

    // Initialize accumulators for all budgets
    const result = new Map<
      string,
      {
        available: Balance;
        activity: Balance;
        assigned: Balance;
        activityThrough: Balance; // Activity through end of month (for available calc)
      }
    >();

    for (const budget of this._budgets) {
      result.set(budget.id, { available: 0, activity: 0, assigned: 0, activityThrough: 0 });
    }

    for (const effect of this.budgetEffects()) {
      const acc = result.get(effect.budget.id);
      if (!acc) continue;
      if (isSameMonth(effect.date, date)) acc.activity += effect.amount;
      if (isBefore(effect.date, endOfMonthDate)) acc.activityThrough += effect.amount;
    }

    // Single pass through assignments for assigned amounts    // Single pass through assignments for assigned amounts
    let totalAssignedThroughMonth = 0;
    for (const a of this.assignments) {
      if (!a.date || !a.budget) continue;

      const isInMonth = isSameMonth(a.date, date);
      const isThroughMonth = isBefore(a.date, endOfMonthDate);

      const acc = result.get(a.budget.id);
      if (!acc) continue;

      if (isInMonth) {
        acc.assigned += a.amount;
      }
      if (isThroughMonth && !a.budget.isToBeBudgeted) {
        // For available calculation: add to budget's assigned
        acc.available += a.amount;
        totalAssignedThroughMonth += a.amount;
      }
    }

    // Finalize available calculations
    for (const [budgetId, acc] of result) {
      const budget = this._budgets.find((b) => b.id === budgetId);
      if (budget?.isToBeBudgeted) {
        // "To Be Budgeted" = all activity - all assignments to other budgets
        acc.available = acc.activityThrough - totalAssignedThroughMonth;
      } else {
        // Regular budget: available = assigned + activity
        acc.available += acc.activityThrough;
      }
    }

    // Convert to final format (remove activityThrough)
    const finalResult = new Map<
      string,
      { available: Balance; activity: Balance; assigned: Balance }
    >();
    for (const [budgetId, acc] of result) {
      finalResult.set(budgetId, {
        available: acc.available,
        activity: acc.activity,
        assigned: acc.assigned,
      });
    }

    // Cache the result
    this._budgetValuesCache.set(monthKey, finalResult);

    return finalResult;
  }

  budgetAvailableForMonth(budget: Budget, date: Date): Balance {
    const values = this.getAllBudgetValuesForMonth(date);
    return values.get(budget.id)?.available ?? 0;
  }

  budgetActivityForMonth(budget: Budget, date: Date): Balance {
    const values = this.getAllBudgetValuesForMonth(date);
    return values.get(budget.id)?.activity ?? 0;
  }

  budgetAssignedForMonth(budget: Budget, date: Date): Balance {
    const values = this.getAllBudgetValuesForMonth(date);
    return values.get(budget.id)?.assigned ?? 0;
  }

  /**
   * Builds the payee -> budget map from existing transactions.
   * Transactions are sorted by date so the most recent budget wins.
   */
  buildPayeeBudgetMap() {
    this.payeeBudgetMap.clear();

    // Sort transactions by date (oldest first so newest overwrites)
    const sortedTransactions = [...this.transactions].sort((a, b) => {
      if (!a.date || !b.date) return 0;
      return a.date.getTime() - b.date.getTime();
    });

    sortedTransactions.forEach((t) => {
      this.updatePayeeBudget(t);
    });
  }

  /**
   * Updates the payee -> budget mapping for a transaction.
   * Call this when a transaction is saved. Tracking accounts don't count: their categories have no effect.
   */
  updatePayeeBudget(transaction: Transaction) {
    if (!transaction.needsCategory) return;
    if (transaction.payee && transaction.postings.length > 0 && transaction.postings[0].budget) {
      this.payeeBudgetMap.set(transaction.payee.id, transaction.postings[0].budget);
    }
  }

  /**
   * Gets the last used budget for a payee, if any.
   */
  getLastBudgetForPayee(payeeId: string): Budget | undefined {
    return this.payeeBudgetMap.get(payeeId);
  }
}
