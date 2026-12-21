import {
  type Change,
  compareBytes,
  derivedId,
  isId,
  MIN_HLC,
  orderAt,
  type Replica,
  type Write,
} from "@peanuts/sync";
import { endOfMonth, isBefore, isSameDay, isSameMonth, startOfMonth } from "date-fns";
import { computed, type ObservableMap, observable, runInAction } from "mobx";
import { Account } from "@/models/Account";
import { Budget, BudgetCategory, INFLOW_ID } from "@/models/Budget";
import { Transaction } from "@/models/Transaction";
import { serializeDate } from "@/utils/dateSerialize";
import type { Amount, Balance } from "@/utils/types";
import type { BalanceAssertion } from "./BalanceAssertion";
import { integer, type Read, sameValue, text, toPlainDate } from "./fields";
import { Goal } from "./Goal";
import type { Model } from "./Model";
import { Move } from "./Move";
import { Payee } from "./Payee";
import { RecurringTemplate } from "./RecurringTemplate";
import { hiddenOccurrences, isStale, type Occurrence, type Rule } from "./repeats";
import { Transfer } from "./Transfer";

/** The data model version this client knows (docs/sync.md §9.2) */
export const SCHEMA = 1;

/** What a ledger needs of a sync client */
export interface LedgerClient {
  readonly replica: Replica;
  set(writes: Write[]): Promise<unknown>;
  /** Writes due occurrences (docs/sync.md §9.5) */
  generate(): Promise<unknown>;
}

export interface LedgerOptions {
  /** Fingerprint of the person using the ledger, written as moves' `by` */
  me?: string | null;
  /** Plain date; occurrences after it are upcoming */
  today?: string;
  now?: () => number;
  /** A write that failed; what it showed is taken back */
  onError?: (error: unknown) => void;
}

/** An amount that counts towards a budget's activity; see `Ledger.budgetEffects` */
export interface BudgetEffect {
  date: Date;
  budget: Budget;
  amount: Amount;
  /** The payee, or for a transfer the tracking account */
  label: string;
  note: string;
}

/** Where a moved envelope goes */
export type BudgetPlace =
  | { before: Budget }
  | { after: Budget }
  | { firstIn: BudgetCategory | null }
  | { lastIn: BudgetCategory | null };

/** A row of an account the user can act on */
export type Entry = Transaction | Transfer;

const KINDS = ["a", "g", "b", "p", "t", "x", "m", "r", "o"] as const;
type Kind = (typeof KINDS)[number];

const MAKE: Record<Kind, (ledger: Ledger, id: string) => Model> = {
  a: (ledger, id) => new Account({ ledger, id }),
  g: (ledger, id) => new BudgetCategory({ ledger, id }),
  b: (ledger, id) => new Budget({ ledger, id }),
  p: (ledger, id) => new Payee({ ledger, id }),
  t: (ledger, id) => new Transaction({ ledger, id }),
  x: (ledger, id) => new Transfer({ ledger, id }),
  m: (ledger, id) => new Move({ ledger, id }),
  r: (ledger, id) => new RecurringTemplate({ ledger, id }),
  o: (ledger, id) => new Goal({ ledger, id }),
};

/** Kinds that link to a kind: when its live records change, their links are read again */
const LINKED_FROM: Partial<Record<Kind, Kind[]>> = {
  a: ["t", "x", "r"],
  g: ["b"],
  b: ["t", "x", "m", "r", "o"],
  p: ["t", "r"],
};

const isKind = (prefix: string): prefix is Kind => (KINDS as readonly string[]).includes(prefix);

/** Sorting by order: by `order`, null last, then record ID */
const byOrder = (
  a: { order: string | null; id: string },
  b: { order: string | null; id: string }
) =>
  a.order === b.order
    ? compareBytes(a.id, b.id)
    : a.order === null
      ? 1
      : b.order === null
        ? -1
        : compareBytes(a.order, b.order);

interface Staged {
  write: Write;
  token: number;
}

/**
 * A ledger space as MobX state: live records of the replica as models, with what this tab
 * wrote shown at once. Changes are writes, one user action per `act`.
 */
export class Ledger {
  readonly space: string;
  readonly me: string | null;

  private client: LedgerClient;
  private now: () => number;
  private onError: (error: unknown) => void;
  private live = Object.fromEntries(
    KINDS.map((k) => [k, observable.map<string, Model>({}, { deep: false })])
  ) as Record<Kind, ObservableMap<string, Model>>;
  /** Values written but not yet stored, by `record/field` */
  private pending = new Map<string, { value: unknown; token: number }>();
  private pendingFields = new Map<string, number>();
  /** Objects to show for records that become live, so that references to them stay valid */
  private adopting = new Map<string, Model>();
  private batch: Map<string, Staged> | null = null;
  private token = 0;
  private writing = new Set<Promise<void>>();
  private unsubscribe: () => void;

  /** Bumped by every change: caches of computed values compare it */
  @observable
  accessor _version = 0;

  @observable
  accessor name: string = "";

  @observable
  accessor schema: number = SCHEMA;

  @observable
  accessor today: string;

  /** New entries opened for editing, shown in their account but not written until saved */
  readonly unsaved = observable.set<Entry>([], { deep: false });

  balanceAssertions: BalanceAssertion[] = [];
  fileName: string = "";
  currency: string = "EUR";
  currencyFormat = "{amount} {code}";

  /** Cache for budget calculations - invalidated on version change */
  private _budgetCacheVersion = -1;
  private _budgetValuesCache: Map<
    number,
    Map<string, { available: Balance; activity: Balance; assigned: Balance }>
  > = new Map();

  private _accountBalanceCacheVersion = -1;
  private _accountBalanceCache: Map<string, Balance> = new Map();

  private _clearedAccountBalanceCacheVersion = -1;
  private _clearedAccountBalanceCache: Map<string, Balance> = new Map();

  private _effectsVersion = -1;
  private _effects: (BudgetEffect & { month: number })[] = [];

  private _payeeBudgetVersion = -1;
  private _payeeBudgets: Map<string, Budget> = new Map();

  constructor(client: LedgerClient, space: string, options: LedgerOptions = {}) {
    this.client = client;
    this.space = space;
    this.me = options.me ?? null;
    this.now = options.now ?? Date.now;
    this.today = options.today ?? toPlainDate(new Date(this.now()));
    this.onError = options.onError ?? ((error) => console.error(error));
    this.refresh(client.replica.recordIds(space));
    this.unsubscribe = client.replica.subscribe((change) => this.applyChange(change));
  }

  /** Stops following the replica */
  dispose() {
    this.unsubscribe();
  }

  /** A client that knows a lower schema shows the ledger read-only */
  get readOnly(): boolean {
    return this.schema > SCHEMA;
  }

  // Reading

  private applyChange(change: Change) {
    if (change.dropped.includes(this.space)) {
      runInAction(() => {
        for (const map of Object.values(this.live)) map.clear();
        this._version++;
      });
    }
    const records = new Set<string>();
    for (const c of change.cells) if (c.space === this.space) records.add(c.record);
    if (records.size) this.refresh(records);
  }

  private reader(record: string): Read {
    const { replica } = this.client;
    return (field) => {
      const p = this.pending.get(`${record}/${field}`);
      return p ? p.value : replica.value({ space: this.space, record, field });
    };
  }

  /** Whether a record has cells here, live or not */
  hasRecord(record: string) {
    return this.pendingFields.has(record) || !!this.client.replica.record(this.space, record)?.size;
  }

  private isTouched(record: string) {
    if (this.pendingFields.has(record)) return true;
    for (const e of this.client.replica.record(this.space, record)?.values() ?? [])
      if (e.hlc !== MIN_HLC) return true;
    return false;
  }

  /** Loads records from their cells: live ones as models, others removed */
  private refresh(records: Iterable<string>) {
    runInAction(() => {
      const changedKinds = new Set<Kind>();
      const loaded: Model[] = [];
      for (const id of records) {
        if (id === "ledger") {
          const read = this.reader(id);
          this.name = text(read("name"));
          this.schema = integer(read("schema"), SCHEMA);
          continue;
        }
        const kind = id.slice(0, id.indexOf("_"));
        if (!isKind(kind) || !isId(kind, id)) continue;
        const map = this.live[kind];
        const read = this.reader(id);
        const created = read("created");
        const existing = map.get(id);
        if (!Number.isSafeInteger(created) || read("deleted") === true) {
          if (existing && map.delete(id)) changedKinds.add(kind);
          continue;
        }
        const model = existing ?? this.adopting.get(id) ?? MAKE[kind](this, id);
        model.created = created as number;
        model.load(read);
        if (model instanceof Transaction) model.touched = this.isTouched(id);
        if (!existing) {
          map.set(id, model);
          changedKinds.add(kind);
        }
        loaded.push(model);
      }
      for (const model of loaded) model.resolve();
      const linking = new Set([...changedKinds].flatMap((k) => LINKED_FROM[k] ?? []));
      for (const kind of linking) for (const model of this.live[kind].values()) model.resolve();
      this._version++;
    });
  }

  private values<M extends Model>(kind: Kind): M[] {
    return [...this.live[kind].values()] as M[];
  }

  private lookup<M extends Model>(kind: Kind, id: string | null | undefined): M | null {
    return id ? ((this.live[kind].get(id) as M | undefined) ?? null) : null;
  }

  @computed({ keepAlive: true })
  get accounts(): Account[] {
    return this.values<Account>("a").sort(byOrder);
  }

  @computed({ keepAlive: true })
  get budgetCategories(): BudgetCategory[] {
    return this.values<BudgetCategory>("g").sort(byOrder);
  }

  /** Every envelope, "To Be Budgeted" included, in shown order within their groups */
  @computed({ keepAlive: true })
  get _budgets(): Budget[] {
    return this.values<Budget>("b").sort(byOrder);
  }

  @computed({ keepAlive: true })
  get payees(): Payee[] {
    return this.values<Payee>("p");
  }

  /** Transactions shown and counted: in a live account, and not hidden occurrences */
  @computed({ keepAlive: true })
  get transactions(): Transaction[] {
    const hidden = this.hiddenOccurrences;
    return this.values<Transaction>("t").filter((t) => t.account && !hidden.has(t.id));
  }

  /** Transfers between live accounts */
  @computed({ keepAlive: true })
  get transfers(): Transfer[] {
    return this.values<Transfer>("x").filter((t) => t.fromAccount && t.toAccount);
  }

  /** Transactions and transfers hidden because their account isn't live */
  @computed
  get orphanCount(): number {
    return (
      this.values<Transaction>("t").filter((t) => !t.account).length +
      this.values<Transfer>("x").filter((t) => !t.fromAccount || !t.toAccount).length
    );
  }

  /** Moves that count: those with a month */
  @computed({ keepAlive: true })
  get moves(): Move[] {
    return this.values<Move>("m").filter((m) => m.month);
  }

  @computed({ keepAlive: true })
  get recurringTemplates(): RecurringTemplate[] {
    return this.values<RecurringTemplate>("r");
  }

  @computed({ keepAlive: true })
  get goals(): Goal[] {
    return this.values<Goal>("o");
  }

  /** Untouched occurrences shown nowhere (docs/sync.md §9.5) */
  @computed({ keepAlive: true })
  get hiddenOccurrences(): Set<string> {
    const byTemplate = new Map<string, Occurrence[]>();
    for (const t of this.live.t.values() as IterableIterator<Transaction>) {
      if (!t.recurringTemplateId || !t.occurrence) continue;
      const list = byTemplate.get(t.recurringTemplateId) ?? [];
      list.push({
        id: t.id,
        occurrence: t.occurrence,
        date: t.date && toPlainDate(t.date),
        touched: t.touched,
      });
      byTemplate.set(t.recurringTemplateId, list);
    }
    const hidden = new Set<string>();
    for (const [id, occurrences] of byTemplate) {
      const rule = this.lookup<RecurringTemplate>("r", id)?.rule;
      if (rule) for (const o of hiddenOccurrences(rule, occurrences, this.today)) hidden.add(o);
    }
    return hidden;
  }

  getAccount(name: string): Account | undefined {
    return this.accounts.find((a) => a.name === name);
  }

  getAccountByID(id: string | null | undefined): Account | null {
    return this.lookup("a", id);
  }

  getBudget(name: string): Budget | undefined {
    return this._budgets.find((a) => a.name === name);
  }

  getBudgetByID(id: string | null | undefined): Budget | null {
    return this.lookup("b", id);
  }

  getBudgetCategoryByID(id: string | null | undefined): BudgetCategory | null {
    return this.lookup("g", id);
  }

  getInflowBudget(): Budget | undefined {
    return this.lookup<Budget>("b", INFLOW_ID) ?? undefined;
  }

  getPayeeByID(id: string | null | undefined): Payee | null {
    return this.lookup("p", id);
  }

  getTemplateByID(id: string | null | undefined): RecurringTemplate | null {
    return this.lookup("r", id);
  }

  /** A transaction or transfer shown in an account, unsaved ones included */
  getEntryByID(id: string | null | undefined): Entry | null {
    if (!id) return null;
    for (const entry of this.unsaved) if (entry.id === id) return entry;
    const transaction = this.lookup<Transaction>("t", id);
    if (transaction && this.transactions.includes(transaction)) return transaction;
    const transfer = this.lookup<Transfer>("x", id);
    return transfer && this.transfers.includes(transfer) ? transfer : null;
  }

  /** Whether the ledger shows this object as a live record */
  isLive(model: Model): boolean {
    const kind = model.prefix;
    return isKind(kind) && this.live[kind].get(model.id) === model;
  }

  // Writing

  /** Runs `fn` as one user action: what it adds, changes and removes is written with one tick */
  act<T>(fn: () => T): T {
    if (this.batch) return fn();
    const batch = new Map<string, Staged>();
    this.batch = batch;
    try {
      return runInAction(fn);
    } finally {
      this.batch = null;
      this.commit([...batch.values()]);
    }
  }

  /** Shows writes at once, and writes them with the action they're part of */
  private stage(writes: { record: string; field: string; value: unknown }[]) {
    if (!writes.length) return;
    const staged = writes.map((w) => ({ write: { space: this.space, ...w }, token: ++this.token }));
    for (const { write, token } of staged) {
      const key = `${write.record}/${write.field}`;
      if (!this.pending.has(key))
        this.pendingFields.set(write.record, (this.pendingFields.get(write.record) ?? 0) + 1);
      this.pending.set(key, { value: write.value, token });
    }
    this.refresh(new Set(staged.map((s) => s.write.record)));
    if (!this.batch) {
      this.commit(staged);
      return;
    }
    for (const s of staged) {
      const key = `${s.write.record}/${s.write.field}`;
      this.batch.delete(key);
      this.batch.set(key, s);
    }
  }

  private commit(staged: Staged[]) {
    if (!staged.length) return;
    const done: Promise<void> = this.client
      .set(staged.map((s) => s.write))
      .then(
        () => {},
        (error) => this.onError(error)
      )
      .then(() => {
        for (const { write, token } of staged) {
          const key = `${write.record}/${write.field}`;
          if (this.pending.get(key)?.token !== token) continue;
          this.pending.delete(key);
          const left = (this.pendingFields.get(write.record) ?? 1) - 1;
          if (left) this.pendingFields.set(write.record, left);
          else this.pendingFields.delete(write.record);
        }
        this.refresh(new Set(staged.map((s) => s.write.record)));
        this.writing.delete(done);
      });
    this.writing.add(done);
  }

  /** Resolves once everything written so far is stored */
  async settled() {
    while (this.writing.size) await Promise.all([...this.writing]);
  }

  /** Writes due occurrences once what was written is stored, such as after a template changed */
  async generate() {
    await this.settled();
    await this.client.generate();
  }

  /**
   * Writes a draft as a new record. A record that has cells already, such as a conversion's
   * target, gets every field, and `deleted` false.
   */
  add<M extends Model>(model: M): M {
    if (this.isLive(model)) return model;
    if (model instanceof Transaction || model instanceof Transfer)
      runInAction(() => this.unsaved.delete(model));
    const existing = this.hasRecord(model.id);
    const writes: { record: string; field: string; value: unknown }[] = [];
    for (const [field, value] of Object.entries(model.toFields()))
      if (existing || !sameValue(value, model.defaults[field]))
        writes.push({ record: model.id, field, value });
    if (existing && this.reader(model.id)("deleted") !== undefined)
      writes.push({ record: model.id, field: "deleted", value: false });
    writes.push({ record: model.id, field: "created", value: model.created ?? this.now() });
    this.adopting.set(model.id, model);
    try {
      this.stage(writes);
    } finally {
      this.adopting.delete(model.id);
    }
    return model;
  }

  /** Changes a live record; `fn` sets its new values. A draft just changes. */
  change<M extends Model>(model: M, fn: (model: M) => void) {
    if (!this.isLive(model)) {
      runInAction(() => fn(model));
      return;
    }
    const before = model.toFields();
    runInAction(() => fn(model));
    const after = model.toFields();
    this.stage(
      Object.keys(after)
        .filter((field) => !sameValue(before[field], after[field]))
        .map((field) => ({ record: model.id, field, value: after[field] }))
    );
  }

  /** Deletes a record; an unsaved entry is dropped */
  remove(model: Model) {
    if ((model instanceof Transaction || model instanceof Transfer) && this.unsaved.has(model)) {
      runInAction(() => this.unsaved.delete(model));
      return;
    }
    if (this.isLive(model)) this.stage([{ record: model.id, field: "deleted", value: true }]);
  }

  /** Undoes `remove`, showing the same object again */
  restore(model: Model) {
    if (this.isLive(model) || !this.hasRecord(model.id)) return;
    this.adopting.set(model.id, model);
    try {
      this.stage([{ record: model.id, field: "deleted", value: false }]);
    } finally {
      this.adopting.delete(model.id);
    }
  }

  /** Shows a new entry in its account for editing, without writing it */
  addUnsaved(entry: Entry) {
    runInAction(() => this.unsaved.add(entry));
  }

  /** Writes an edited copy of an entry: creates it if it's unsaved, else writes what changed */
  save(original: Entry, draft: Entry) {
    const copy = (entry: Entry) => {
      if (entry instanceof Transaction && draft instanceof Transaction) entry.copyFrom(draft);
      else if (entry instanceof Transfer && draft instanceof Transfer) entry.copyFrom(draft);
    };
    this.act(() => {
      if (this.isLive(original)) this.change(original, copy);
      else {
        runInAction(() => copy(original));
        this.add(original);
      }
    });
  }

  @computed
  get unsavedEntries(): Entry[] {
    return [...this.unsaved];
  }

  setName(name: string) {
    this.stage([{ record: "ledger", field: "name", value: name }]);
  }

  setToday(today: string) {
    if (today !== this.today)
      runInAction(() => {
        this.today = today;
      });
  }

  /** Keys that put a new item last among `items`, and new keys for items that make room */
  private appendOrder<M extends Model & { order: string | null }>(items: M[], model: M) {
    const { key, siblings } = orderAt(
      items.map((item) => ({ item, key: item.order })),
      items.length
    );
    for (const s of siblings)
      this.change(s.item, (m) => {
        m.order = s.key;
      });
    runInAction(() => {
      model.order = key;
    });
  }

  private envelopesIn(group: BudgetCategory | null, except?: Budget) {
    return this._budgets.filter(
      (b) => b !== except && !b.isToBeBudgeted && b.budgetCategory === group
    );
  }

  addAccount(account: Account) {
    this.act(() => {
      this.appendOrder(this.accounts, account);
      this.add(account);
    });
  }

  addBudget(budget: Budget) {
    this.act(() => {
      this.appendOrder(this.envelopesIn(budget.budgetCategory), budget);
      this.add(budget);
    });
  }

  addBudgetCategory(category: BudgetCategory) {
    this.act(() => {
      this.appendOrder(this.budgetCategories, category);
      this.add(category);
    });
  }

  addPayee(payee: Payee) {
    this.add(payee);
  }

  /** Moves into or out of `budget` for `month`, newest first, then by ID */
  movesFor(budget: Budget, month: Date): Move[] {
    return this.moves
      .filter((m) => (m.from === budget || m.to === budget) && isSameMonth(m.month!, month))
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
      );
  }

  /** What `budget` got in each month it has moves, by the month's first day (yyyy-MM-dd) */
  assignedByMonth(budget: Budget): Map<string, Amount> {
    const result = new Map<string, Amount>();
    for (const m of this.moves) {
      const amount = m.amountFor(budget);
      if (amount === 0) continue;
      const key = serializeDate(startOfMonth(m.month!));
      result.set(key, (result.get(key) ?? 0) + amount);
    }
    return result;
  }

  /**
   * Makes what `budget` got in `month` come to `amount`, moving the difference from or to
   * "To be budgeted". Changing it again on the same day adjusts that day's move of one's own.
   */
  setAssigned(budget: Budget, month: Date, amount: Amount) {
    const inflow = this.getInflowBudget();
    if (!inflow || budget === inflow) return;
    const difference = amount - this.budgetAssignedForMonth(budget, month);
    if (difference === 0) return;

    const now = new Date(this.now());
    const today = this.movesFor(budget, month).find(
      (m) =>
        m.otherThan(budget) === inflow && !m.note && m.by === this.me && isSameDay(m.createdAt, now)
    );
    if (!today) {
      this.moveAssigned(inflow, budget, month, difference);
      return;
    }
    const net = today.amountFor(budget) + difference;
    if (net === 0) {
      this.removeMove(today);
      return;
    }
    this.change(today, (m) => {
      m.from = net > 0 ? inflow : budget;
      m.to = net > 0 ? budget : inflow;
      m.amount = Math.abs(net);
    });
  }

  /** Moves `amount` from one envelope to another for `month`; a negative amount goes the other way */
  moveAssigned(from: Budget, to: Budget, month: Date, amount: Amount, note = ""): Move | null {
    if (from === to || amount === 0) return null;
    const move = new Move({ ledger: this, id: null });
    move.from = amount > 0 ? from : to;
    move.to = amount > 0 ? to : from;
    move.amount = Math.abs(amount);
    move.month = startOfMonth(month);
    move.note = note;
    move.by = this.me;
    return this.add(move);
  }

  removeMove(move: Move) {
    this.remove(move);
  }

  /** Puts back a removed move */
  restoreMove(move: Move) {
    this.restore(move);
  }

  /** Moves `budget` next to another one, joining its group, or to the top or end of a group */
  moveBudget(budget: Budget, place: BudgetPlace) {
    const next = "before" in place ? place.before : "after" in place ? place.after : null;
    if (next === budget) return;
    const group = next
      ? next.budgetCategory
      : "firstIn" in place
        ? place.firstIn
        : (place as { lastIn: BudgetCategory | null }).lastIn;
    const siblings = this.envelopesIn(group, budget);
    const index = next
      ? siblings.indexOf(next) + ("after" in place ? 1 : 0)
      : "firstIn" in place
        ? 0
        : siblings.length;
    // Dropped where it was: nothing to write
    if (budget.budgetCategory === group && this.envelopesIn(group).indexOf(budget) === index)
      return;
    const { key, siblings: moved } = orderAt(
      siblings.map((item) => ({ item, key: item.order })),
      index
    );
    this.act(() => {
      for (const s of moved)
        this.change(s.item, (b) => {
          b.order = s.key;
        });
      this.change(budget, (b) => {
        b.order = key;
        b.budgetCategory = group;
      });
    });
  }

  /** Moves a group next to another one */
  moveBudgetCategory(
    category: BudgetCategory,
    place: { before: BudgetCategory } | { after: BudgetCategory }
  ) {
    const next = "before" in place ? place.before : place.after;
    if (next === category) return;
    const siblings = this.budgetCategories.filter((c) => c !== category);
    const index = siblings.indexOf(next) + ("after" in place ? 1 : 0);
    // Dropped where it was: nothing to write
    if (this.budgetCategories.indexOf(category) === index) return;
    const { key, siblings: moved } = orderAt(
      siblings.map((item) => ({ item, key: item.order })),
      index
    );
    this.act(() => {
      for (const s of moved)
        this.change(s.item, (c) => {
          c.order = s.key;
        });
      this.change(category, (c) => {
        c.order = key;
      });
    });
  }

  /** Deletes a group; its envelopes show ungrouped until it is restored */
  removeBudgetCategory(category: BudgetCategory) {
    this.remove(category);
  }

  restoreBudgetCategory(category: BudgetCategory) {
    this.restore(category);
  }

  /**
   * Merge payees into `target`: their transactions and recurring templates
   * are repointed, their names and import aliases become import aliases of
   * the target (so future imports match it), and they are deleted.
   */
  mergePayees(target: Payee, sources: Payee[]) {
    const merged = sources.filter((p) => p.id !== target.id);
    if (merged.length === 0) return;
    const ids = new Set(merged.map((p) => p.id));
    this.act(() => {
      for (const t of this.values<Transaction>("t"))
        if (t.payee && ids.has(t.payee.id))
          this.change(t, (x) => {
            x.payee = target;
          });
      for (const r of this.recurringTemplates)
        if (r.payee && ids.has(r.payee.id))
          this.change(r, (x) => {
            x.payee = target;
          });
      const names = new Set(target.importNames);
      for (const source of merged)
        for (const name of [source.name, ...source.importNames]) {
          const trimmed = name.trim();
          if (trimmed) names.add(trimmed);
        }
      this.change(target, (p) => {
        p.importNames = [...names];
      });
      for (const source of merged) this.remove(source);
    });
  }

  deleteTransaction(transaction: Transaction) {
    this.remove(transaction);
  }

  deleteTransfer(transfer: Transfer) {
    this.remove(transfer);
  }

  /** Makes a transaction the first occurrence of a new template (docs/sync.md §9.5) */
  convertToTemplate(
    transaction: Transaction,
    rule: Omit<Rule, "start">,
    values?: Partial<Pick<RecurringTemplate, "account" | "payee" | "budget" | "amount" | "note">>
  ): RecurringTemplate {
    const date = toPlainDate(transaction.date ?? new Date(this.now()));
    const template = new RecurringTemplate({
      ledger: this,
      id: derivedId("r", `template|${transaction.id}`),
    });
    template.rule = { ...rule, start: date };
    template.account = values?.account ?? transaction.account;
    template.payee = values?.payee !== undefined ? values.payee : transaction.payee;
    template.budget =
      values?.budget !== undefined ? values.budget : (transaction.postings[0]?.budget ?? null);
    template.note = values?.note ?? transaction.postings[0]?.note ?? "";
    template.amount = values?.amount ?? transaction.amount;
    this.act(() => {
      this.change(transaction, (t) => {
        t.recurringTemplateId = template.id;
        t.occurrence = date;
      });
      this.add(template);
    });
    return template;
  }

  /**
   * Deletes a template with its untouched occurrences that are upcoming or that an older rule
   * made (docs/sync.md §9.5); the others stay as ordinary transactions
   */
  deleteTemplate(template: RecurringTemplate) {
    const rule = template.rule;
    const doomed = this.values<Transaction>("t").filter((t) => {
      if (t.recurringTemplateId !== template.id || !t.occurrence || t.touched) return false;
      const date = t.date && toPlainDate(t.date);
      if (date !== null && date > this.today) return true;
      return !!rule && isStale(rule, { id: t.id, occurrence: t.occurrence, date, touched: false });
    });
    this.act(() => {
      this.remove(template);
      for (const t of doomed) this.remove(t);
    });
  }

  // Figures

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

  /** The goals of envelopes that aren't archived, to save up, in envelope order */
  @computed
  get savingsGoals(): Goal[] {
    return this.activeBudgets.flatMap((b) => (b.goal?.type === "available" ? [b.goal] : []));
  }

  /** Every account's balance, by account ID */
  getAllAccountBalances(): Map<string, Balance> {
    if (this._accountBalanceCacheVersion === this._version) return this._accountBalanceCache;
    const result = new Map<string, Balance>();
    for (const account of this.accounts) result.set(account.id, 0);
    for (const t of this.transactions) {
      if (t.isFuture || !t.account) continue;
      result.set(t.account.id, (result.get(t.account.id) ?? 0) + t.amount);
    }
    for (const t of this.transfers) {
      if (t.isFuture) continue;
      if (t.fromAccount)
        result.set(t.fromAccount.id, (result.get(t.fromAccount.id) ?? 0) - t.amount);
      if (t.toAccount) result.set(t.toAccount.id, (result.get(t.toAccount.id) ?? 0) + t.amount);
    }
    this._accountBalanceCache = result;
    this._accountBalanceCacheVersion = this._version;
    return result;
  }

  getAccountBalance(account: Account): Balance {
    return this.getAllAccountBalances().get(account.id) ?? 0;
  }

  /** Every account's balance of cleared entries, by account ID */
  getAllClearedAccountBalances(): Map<string, Balance> {
    if (this._clearedAccountBalanceCacheVersion === this._version)
      return this._clearedAccountBalanceCache;
    const result = new Map<string, Balance>();
    for (const account of this.accounts) result.set(account.id, 0);
    for (const t of this.transactions) {
      if (t.isFuture || !t.account || t.status !== "cleared") continue;
      result.set(t.account.id, (result.get(t.account.id) ?? 0) + t.amount);
    }
    for (const t of this.transfers) {
      if (t.isFuture) continue;
      if (t.fromAccount && t.fromStatus === "cleared")
        result.set(t.fromAccount.id, (result.get(t.fromAccount.id) ?? 0) - t.amount);
      if (t.toAccount && t.toStatus === "cleared")
        result.set(t.toAccount.id, (result.get(t.toAccount.id) ?? 0) + t.amount);
    }
    this._clearedAccountBalanceCache = result;
    this._clearedAccountBalanceCacheVersion = this._version;
    return result;
  }

  getClearedAccountBalance(account: Account): Balance {
    return this.getAllClearedAccountBalances().get(account.id) ?? 0;
  }

  transactionsForAccount(account: Account) {
    return this.transactions.filter((tr) => tr.account === account);
  }

  /** What an account's register shows, unsaved entries included */
  transactionsAndBalancesForAccount(account: Account) {
    return [
      ...this.transactions.filter((tr) => tr.account === account),
      ...this.balanceAssertions.filter((tr) => tr.account === account),
      ...this.transfers.filter((tr) => tr.fromAccount === account || tr.toAccount === account),
      ...this.unsavedEntries.filter((e) =>
        e instanceof Transaction
          ? e.account === account
          : e.fromAccount === account || e.toAccount === account
      ),
    ];
  }

  activityForMonth(date: Date): Balance {
    return (
      this.transactions
        // Include transactions up to end of month, but exclude future (after today)
        .filter((t) => isBefore(t.date!, endOfMonth(date)) && !t.isFuture)
        // Exclude tracking accounts from budget calculations
        .filter((t) => t.account?.type !== "tracking")
        .reduce((sum, t) => sum + t.amount, 0)
    );
  }

  /** What all envelopes got in the month, from "To be budgeted" */
  assignedForMonth(date: Date): Balance {
    return this.moves
      .filter((m) => isSameMonth(m.month!, date))
      .reduce((sum, m) => sum + handedOut(m), 0);
  }

  /** What all envelopes got in the months after the given one */
  assignedAfterMonth(date: Date): Balance {
    const endOfGivenMonth = endOfMonth(date);
    return this.moves
      .filter((m) => m.month! > endOfGivenMonth)
      .reduce((sum, m) => sum + handedOut(m), 0);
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
    const month = monthKey(date);
    let total = 0;
    for (const effect of this.effects()) {
      if (effect.budget.isToBeBudgeted && effect.month > month) total += effect.amount;
    }
    return total;
  }

  /**
   * Every amount that counts as activity of a budget, up to today: postings in
   * budget accounts, and transfers between a budget and a tracking account
   * (to the transfer's budget, or "To be budgeted").
   */
  *budgetEffects(): Generator<BudgetEffect> {
    yield* this.effects();
  }

  /** Budget effects with their months, for this version */
  private effects() {
    if (this._effectsVersion !== this._version) {
      this._effects = [...this.findEffects()].map((e) => ({ ...e, month: monthKey(e.date) }));
      this._effectsVersion = this._version;
    }
    return this._effects;
  }

  private *findEffects(): Generator<BudgetEffect> {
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

  /** Every envelope's available, activity and assigned for a month, by envelope ID */
  getAllBudgetValuesForMonth(
    date: Date
  ): Map<string, { available: Balance; activity: Balance; assigned: Balance }> {
    const month = monthKey(date);
    if (this._budgetCacheVersion === this._version) {
      const cached = this._budgetValuesCache.get(month);
      if (cached) return cached;
    } else {
      this._budgetValuesCache.clear();
      this._budgetCacheVersion = this._version;
    }

    const result = new Map<
      string,
      { available: Balance; activity: Balance; assigned: Balance; activityThrough: Balance }
    >();
    for (const budget of this._budgets) {
      result.set(budget.id, { available: 0, activity: 0, assigned: 0, activityThrough: 0 });
    }

    for (const effect of this.effects()) {
      const acc = result.get(effect.budget.id);
      if (!acc) continue;
      if (effect.month === month) acc.activity += effect.amount;
      if (effect.month <= month) acc.activityThrough += effect.amount;
    }

    // Moves give envelopes money; "To be budgeted" gets nothing assigned, its available drops
    let totalAssignedThroughMonth = 0;
    for (const m of this.moves) {
      const moveMonth = monthKey(m.month!);
      if (moveMonth > month) continue;
      const isInMonth = moveMonth === month;
      for (const [budget, amount] of [
        [m.to, m.amount],
        [m.from, -m.amount],
      ] as const) {
        if (!budget || budget.isToBeBudgeted) continue;
        const acc = result.get(budget.id);
        if (!acc) continue;
        if (isInMonth) acc.assigned += amount;
        acc.available += amount;
        totalAssignedThroughMonth += amount;
      }
    }

    const finalResult = new Map<
      string,
      { available: Balance; activity: Balance; assigned: Balance }
    >();
    for (const [budgetId, acc] of result) {
      const available =
        budgetId === INFLOW_ID
          ? // "To be budgeted" = all activity - everything moved to other envelopes
            acc.activityThrough - totalAssignedThroughMonth
          : acc.available + acc.activityThrough;
      finalResult.set(budgetId, { available, activity: acc.activity, assigned: acc.assigned });
    }

    this._budgetValuesCache.set(month, finalResult);
    return finalResult;
  }

  budgetAvailableForMonth(budget: Budget, date: Date): Balance {
    return this.getAllBudgetValuesForMonth(date).get(budget.id)?.available ?? 0;
  }

  budgetActivityForMonth(budget: Budget, date: Date): Balance {
    return this.getAllBudgetValuesForMonth(date).get(budget.id)?.activity ?? 0;
  }

  budgetAssignedForMonth(budget: Budget, date: Date): Balance {
    return this.getAllBudgetValuesForMonth(date).get(budget.id)?.assigned ?? 0;
  }

  /**
   * The category of the payee's latest transaction in a budget account, if any; of those on one
   * day, the one made last, then the greatest ID
   */
  getLastBudgetForPayee(payeeId: string): Budget | undefined {
    if (this._payeeBudgetVersion !== this._version) {
      const map = new Map<string, Budget>();
      const dated = this.transactions.filter((t) => t.date);
      dated.sort(
        (a, b) =>
          a.date!.getTime() - b.date!.getTime() ||
          (a.created ?? 0) - (b.created ?? 0) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
      for (const t of dated) {
        const budget = t.postings[0]?.budget;
        if (t.needsCategory && t.payee && budget) map.set(t.payee.id, budget);
      }
      this._payeeBudgets = map;
      this._payeeBudgetVersion = this._version;
    }
    return this._payeeBudgets.get(payeeId);
  }
}

const monthKey = (date: Date) => date.getFullYear() * 12 + date.getMonth();

/** What a move gives the envelopes, not counting "To be budgeted" */
function handedOut(move: Move): Amount {
  let amount = 0;
  if (move.to && !move.to.isToBeBudgeted) amount += move.amount;
  if (move.from && !move.from.isToBeBudgeted) amount -= move.amount;
  return amount;
}
