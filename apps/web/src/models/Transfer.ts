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
import { Model } from "./Model";

const STATUSES = ["open", "cleared"] as const;

export class Transfer extends Model {
  static readonly defaults: Fields = {
    date: null,
    from: null,
    to: null,
    amount: 0,
    note: "",
    envelope: null,
    fromStatus: "open",
    toStatus: "open",
    fromImportId: null,
    toImportId: null,
  };

  @observable
  accessor date: Date | null = null;

  @observable
  accessor fromAccount: Account | null = null;

  @observable
  accessor toAccount: Account | null = null;

  @observable
  accessor amount: Amount = 0;

  @observable
  accessor note: string = "";

  @observable
  accessor budget: Budget | null = null;

  @observable
  accessor fromStatus: "open" | "cleared" = "open";

  @observable
  accessor toStatus: "open" | "cleared" = "open";

  /**
   * Import ids are per side: a transfer between two own accounts shows up on
   * both bank statements, with a different id in each.
   */
  @observable
  accessor fromImportId: string | null = null;

  @observable
  accessor toImportId: string | null = null;

  private refs = {
    from: null as string | null,
    to: null as string | null,
    envelope: null as string | null,
  };

  get prefix() {
    return "x";
  }

  get defaults() {
    return Transfer.defaults;
  }

  toFields(): Fields {
    return {
      date: this.date ? toPlainDate(this.date) : null,
      from: this.fromAccount?.id ?? null,
      to: this.toAccount?.id ?? null,
      amount: this.amount,
      note: this.note,
      envelope: this.budget?.id ?? null,
      fromStatus: this.fromStatus,
      toStatus: this.toStatus,
      fromImportId: this.fromImportId,
      toImportId: this.toImportId,
    };
  }

  load(read: Read) {
    this.refs = {
      from: link(read("from"), "a"),
      to: link(read("to"), "a"),
      envelope: link(read("envelope"), "b"),
    };
    const date = plainDate(read("date"));
    if (date !== (this.date && toPlainDate(this.date))) this.date = date ? dateOf(date) : null;
    this.amount = integer(read("amount"));
    this.note = text(read("note"));
    this.fromStatus = oneOf(read("fromStatus"), STATUSES, "open");
    this.toStatus = oneOf(read("toStatus"), STATUSES, "open");
    this.fromImportId = textOrNull(read("fromImportId"));
    this.toImportId = textOrNull(read("toImportId"));
  }

  resolve() {
    this.fromAccount = this.ledger.getAccountByID(this.refs.from);
    this.toAccount = this.ledger.getAccountByID(this.refs.to);
    this.budget = this.ledger.getBudgetByID(this.refs.envelope);
  }

  @computed
  get isFuture(): boolean {
    if (!this.date) return false;
    return isAfter(this.date, endOfToday());
  }

  toggleFromStatus() {
    this.change((t) => {
      t.fromStatus = t.fromStatus === "cleared" ? "open" : "cleared";
    });
  }

  toggleToStatus() {
    this.change((t) => {
      t.toStatus = t.toStatus === "cleared" ? "open" : "cleared";
    });
  }

  /** Which side of this transfer the given account is on, if any. */
  sideFor(account: Account): "from" | "to" | null {
    if (this.fromAccount === account) return "from";
    if (this.toAccount === account) return "to";
    return null;
  }

  /**
   * The transfer amount as it appears on the given account's statement:
   * negative when money leaves the account, positive when it arrives.
   */
  signedAmountFor(account: Account): Amount {
    return this.sideFor(account) === "from" ? -this.amount : this.amount;
  }

  /** The import id recorded for the given account's side, if any. */
  importIdFor(account: Account): string | null {
    const side = this.sideFor(account);
    if (!side) return null;
    return side === "from" ? this.fromImportId : this.toImportId;
  }

  /**
   * Records that the given account's side of this transfer was seen on an
   * imported statement, which also means the bank has booked it.
   */
  markImported(account: Account, importId: string) {
    const side = this.sideFor(account);
    this.change((t) => {
      if (side === "from") {
        t.fromImportId = importId;
        t.fromStatus = "cleared";
      } else if (side === "to") {
        t.toImportId = importId;
        t.toStatus = "cleared";
      }
    });
  }

  /** A copy to edit; `Ledger.save` writes it back */
  clone(): Transfer {
    const draft = new Transfer({ id: this.id, ledger: this.ledger });
    draft.copyFrom(this);
    return draft;
  }

  /** Takes the values of another copy of this transfer */
  @action
  copyFrom(other: Transfer) {
    this.date = other.date;
    this.fromAccount = other.fromAccount;
    this.toAccount = other.toAccount;
    this.amount = other.amount;
    this.note = other.note;
    this.fromStatus = other.fromStatus;
    this.toStatus = other.toStatus;
    this.budget = other.budget;
    this.fromImportId = other.fromImportId;
    this.toImportId = other.toImportId;
  }

  /** Whether this is a cross-type transfer (budget ↔ tracking) */
  @computed
  get isCrossType(): boolean {
    if (!this.fromAccount || !this.toAccount) return false;
    return this.fromAccount.type !== this.toAccount.type;
  }
}
