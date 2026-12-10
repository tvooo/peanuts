import { observable } from "mobx";
import type { Amount } from "@/utils/types";
import type { Budget } from "./Budget";
import {
  type Fields,
  integer,
  link,
  monthOf,
  plainMonth,
  type Read,
  text,
  textOrNull,
  toPlainMonth,
} from "./fields";
import { Model } from "./Model";

/** Money moved between two envelopes for a month; null is "Ready to Assign" */
export class Move extends Model {
  static readonly defaults: Fields = {
    from: null,
    to: null,
    amount: 0,
    month: null,
    note: "",
    by: null,
  };

  @observable
  accessor from: Budget | null = null;

  @observable
  accessor to: Budget | null = null;

  @observable
  accessor amount: Amount = 0;

  /** The first day of the month it counts for; a move without one counts nowhere */
  @observable
  accessor month: Date | null = null;

  @observable
  accessor note: string = "";

  /** Fingerprint of the person who made it */
  @observable
  accessor by: string | null = null;

  private refs = { from: null as string | null, to: null as string | null };

  get prefix() {
    return "m";
  }

  get defaults() {
    return Move.defaults;
  }

  get createdAt(): Date {
    return new Date(this.created ?? 0);
  }

  toFields(): Fields {
    return {
      from: this.from?.id ?? null,
      to: this.to?.id ?? null,
      amount: this.amount,
      month: this.month ? toPlainMonth(this.month) : null,
      note: this.note,
      by: this.by,
    };
  }

  load(read: Read) {
    this.refs = { from: link(read("from"), "b"), to: link(read("to"), "b") };
    const amount = integer(read("amount"));
    this.amount = amount > 0 ? amount : 0;
    const month = plainMonth(read("month"));
    if (month !== (this.month && toPlainMonth(this.month)))
      this.month = month ? monthOf(month) : null;
    this.note = text(read("note"));
    this.by = textOrNull(read("by"));
  }

  resolve() {
    this.from = this.ledger.getBudgetByID(this.refs.from);
    this.to = this.ledger.getBudgetByID(this.refs.to);
  }

  amountFor(budget: Budget): Amount {
    if (this.to === budget) return this.amount;
    if (this.from === budget) return -this.amount;
    return 0;
  }

  otherThan(budget: Budget): Budget | null {
    return this.to === budget ? this.from : this.to;
  }
}
