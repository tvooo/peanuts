import { isId, randomHex } from "@peanuts/sync";
import { endOfToday, isAfter } from "date-fns";
import { action, computed, observable } from "mobx";
import type { Amount } from "@/utils/types";
import type { Account } from "./Account";
import type { Budget } from "./Budget";
import {
  dateOf,
  type Fields,
  integer,
  link,
  oneOf,
  plainDate,
  type Read,
  text,
  textOrNull,
  toPlainDate,
} from "./fields";
import type { Ledger } from "./Ledger";
import { Model } from "./Model";
import type { Payee } from "./Payee";

const STATUSES = ["open", "cleared"] as const;

/** A posting as a transaction's `postings` cell holds it */
interface PostingFields {
  envelope: string | null;
  amount: number;
  note: string;
}

function readPostings(v: unknown): PostingFields[] {
  if (!Array.isArray(v)) return [];
  const postings: PostingFields[] = [];
  for (const p of v) {
    if (typeof p !== "object" || p === null) return [];
    const { envelope, amount, note } = p as Record<string, unknown>;
    if (envelope !== null && !isId("b", envelope)) return [];
    if (!Number.isSafeInteger(amount) || typeof note !== "string") return [];
    postings.push({ envelope, amount: amount as number, note });
  }
  return postings;
}

export class Transaction extends Model {
  static readonly defaults: Fields = {
    account: null,
    date: null,
    payee: null,
    postings: [],
    status: "open",
    template: null,
    occurrence: null,
    importId: null,
    importPayee: null,
  };

  @observable
  accessor date: Date | null = null;

  @observable
  accessor account: Account | null = null;

  @observable
  accessor payee: Payee | null = null;

  @observable
  accessor postings: TransactionPosting[] = [];

  @observable
  accessor status: "open" | "cleared" = "open";

  @observable
  accessor recurringTemplateId: string | null = null;

  /** The template's date this transaction is for (docs/sync.md §9.5) */
  @observable
  accessor occurrence: string | null = null;

  /** Stable identifier from a bank statement import, used to detect duplicates */
  @observable
  accessor importId: string | null = null;

  /** Raw counterparty name as it appeared in the imported statement */
  @observable
  accessor importPayee: string | null = null;

  /** Whether someone wrote any of its cells, rather than only generating it */
  @observable
  accessor touched: boolean = true;

  private refs = { account: null as string | null, payee: null as string | null };
  private postingsRead: unknown;

  get prefix() {
    return "t";
  }

  get defaults() {
    return Transaction.defaults;
  }

  toFields(): Fields {
    return {
      account: this.account?.id ?? null,
      date: this.date ? toPlainDate(this.date) : null,
      payee: this.payee?.id ?? null,
      postings: this.postings.map((p) => p.toFields()),
      status: this.status,
      template: this.recurringTemplateId,
      occurrence: this.occurrence,
      importId: this.importId,
      importPayee: this.importPayee,
    };
  }

  load(read: Read) {
    this.refs = { account: link(read("account"), "a"), payee: link(read("payee"), "p") };
    const date = plainDate(read("date"));
    if (date !== (this.date && toPlainDate(this.date))) this.date = date ? dateOf(date) : null;
    const postings = read("postings");
    if (postings !== this.postingsRead) {
      this.postingsRead = postings;
      this.postings = readPostings(postings).map((p, i) =>
        TransactionPosting.read(this.ledger, `${this.id}:${i}`, p)
      );
    }
    this.status = oneOf(read("status"), STATUSES, "open");
    this.recurringTemplateId = link(read("template"), "r");
    this.occurrence = plainDate(read("occurrence"));
    this.importId = textOrNull(read("importId"));
    this.importPayee = textOrNull(read("importPayee"));
  }

  resolve() {
    this.account = this.ledger.getAccountByID(this.refs.account);
    this.payee = this.ledger.getPayeeByID(this.refs.payee);
    for (const p of this.postings) p.resolve();
  }

  addsUp(): boolean {
    return this.amount === this.postings.reduce((sum, posting) => posting.amount + sum, 0);
  }

  @computed
  get amount(): Amount {
    return this.postings.reduce((sum, posting) => sum + posting.amount, 0);
  }

  @computed
  get isSplit(): boolean {
    return this.postings.length > 1;
  }

  @computed
  get isValid(): boolean {
    return this.postings.length > 0;
  }

  /** Only budget accounts count categories; in a tracking account they have no effect */
  get needsCategory(): boolean {
    return this.account?.type !== "tracking";
  }

  @computed
  get hasMissingCategory(): boolean {
    if (!this.needsCategory) return false;
    if (this.postings.length === 0) return true;
    return this.postings.some((p) => !p.budget);
  }

  /** Nothing entered yet, like a row just opened with "New transaction" */
  get isBlank(): boolean {
    return !this.payee && this.postings.every((p) => !p.budget && !p.amount && !p.note);
  }

  /** Missing a payee or a category: highlighted, and found by the "Incomplete" filter */
  get isIncomplete(): boolean {
    return !this.payee || this.hasMissingCategory;
  }

  /** Adds a posting to a draft */
  @action
  addPosting() {
    const posting = new TransactionPosting({ ledger: this.ledger, id: null });
    this.postings.push(posting);
  }

  @action
  removePosting(posting: TransactionPosting) {
    const index = this.postings.indexOf(posting);
    if (index !== -1) this.postings.splice(index, 1);
  }

  @computed
  get isFuture(): boolean {
    if (!this.date) return false;
    return isAfter(this.date, endOfToday());
  }

  setStatus(status: "open" | "cleared") {
    this.change((t) => {
      t.status = status;
    });
  }

  toggleStatus() {
    this.setStatus(this.status === "cleared" ? "open" : "cleared");
  }

  /** A copy to edit; `Ledger.save` writes it back */
  clone(): Transaction {
    const draft = new Transaction({ id: this.id, ledger: this.ledger });
    draft.copyFrom(this);
    return draft;
  }

  /** Takes the values of another copy of this transaction */
  @action
  copyFrom(other: Transaction) {
    this.date = other.date;
    this.account = other.account;
    this.payee = other.payee;
    this.status = other.status;
    this.recurringTemplateId = other.recurringTemplateId;
    this.occurrence = other.occurrence;
    this.importId = other.importId;
    this.importPayee = other.importPayee;
    this.postings = other.postings.map((posting) => posting.clone());
  }
}

export class TransactionPosting {
  readonly id: string;

  ledger: Ledger;

  @observable
  accessor budget: Budget | null = null;

  @observable
  accessor amount: Amount = 0;

  @observable
  accessor note: string = "";

  private envelopeId: string | null = null;

  constructor({ id = null, ledger }: { id?: string | null; ledger: Ledger }) {
    this.id = id ?? randomHex(8);
    this.ledger = ledger;
  }

  static read(ledger: Ledger, id: string, fields: PostingFields) {
    const posting = new TransactionPosting({ id, ledger });
    posting.envelopeId = fields.envelope;
    posting.amount = integer(fields.amount);
    posting.note = text(fields.note);
    return posting;
  }

  toFields(): PostingFields {
    return { envelope: this.budget?.id ?? null, amount: this.amount, note: this.note };
  }

  resolve() {
    this.budget = this.ledger.getBudgetByID(this.envelopeId);
  }

  @action
  setBudget(budget: Budget | null) {
    this.budget = budget;
  }

  @action
  setAmount(amount: Amount) {
    this.amount = amount;
  }

  @action
  setNote(note: string) {
    this.note = note;
  }

  clone(): TransactionPosting {
    const draft = new TransactionPosting({ id: this.id, ledger: this.ledger });
    draft.budget = this.budget;
    draft.amount = this.amount;
    draft.note = this.note;
    return draft;
  }
}
