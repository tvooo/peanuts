import { computed, observable, toJS } from "mobx";
import type { RRule } from "rrule";
import type { Amount } from "@/utils/types";
import type { Account } from "./Account";
import type { Budget } from "./Budget";
import { dateOf, type Fields, integer, link, type Read, text } from "./fields";
import { Model } from "./Model";
import type { Payee } from "./Payee";
import { dayBefore, firstAfter, type Rule, readRule, rruleOf, toRRule } from "./repeats";
import type { Transaction } from "./Transaction";

export class RecurringTemplate extends Model {
  static readonly defaults: Fields = {
    rule: null,
    account: null,
    payee: null,
    envelope: null,
    amount: 0,
    note: "",
  };

  @observable
  accessor rule: Rule | null = null;

  @observable
  accessor account: Account | null = null;

  @observable
  accessor amount: Amount = 0;

  @observable
  accessor budget: Budget | null = null;

  @observable
  accessor payee: Payee | null = null;

  @observable
  accessor note: string = "";

  /** For a draft: the transaction it's made from, which becomes its first occurrence */
  source: Transaction | null = null;

  private refs = {
    account: null as string | null,
    payee: null as string | null,
    envelope: null as string | null,
  };

  get prefix() {
    return "r";
  }

  get defaults() {
    return RecurringTemplate.defaults;
  }

  toFields(): Fields {
    return {
      rule: toJS(this.rule),
      account: this.account?.id ?? null,
      payee: this.payee?.id ?? null,
      envelope: this.budget?.id ?? null,
      amount: this.amount,
      note: this.note,
    };
  }

  load(read: Read) {
    this.refs = {
      account: link(read("account"), "a"),
      payee: link(read("payee"), "p"),
      envelope: link(read("envelope"), "b"),
    };
    const rule = read("rule");
    if (JSON.stringify(rule) !== JSON.stringify(this.rule)) this.rule = readRule(rule);
    this.amount = integer(read("amount"));
    this.note = text(read("note"));
  }

  resolve() {
    this.account = this.ledger.getAccountByID(this.refs.account);
    this.payee = this.ledger.getPayeeByID(this.refs.payee);
    this.budget = this.ledger.getBudgetByID(this.refs.envelope);
  }

  get startDate(): Date | null {
    return this.rule ? dateOf(this.rule.start) : null;
  }

  get endDate(): Date | null {
    return this.rule?.end ? dateOf(this.rule.end) : null;
  }

  /** The rule as an RRule, for describing it */
  @computed
  get rrule(): RRule | null {
    return this.rule ? rruleOf(toRRule(this.rule), this.rule.start) : null;
  }

  @computed
  get scheduleDescription(): string {
    return this.rrule?.toText() ?? "No schedule";
  }

  /** About what it books a month */
  get monthlyAmount(): Amount {
    const rule = this.rule;
    if (!rule) return 0;
    const perMonth = { day: 30, week: 4 * (rule.weekdays?.length ?? 1), month: 1, year: 1 / 12 };
    return (this.amount * perMonth[rule.unit]) / rule.every;
  }

  /** "Daily", "Weekly", "Biweekly", "Monthly", "Yearly" or "Other" */
  get recurrence(): string {
    const rule = this.rule;
    if (!rule) return "Other";
    if (rule.unit === "week" && rule.every <= 2) return rule.every === 2 ? "Biweekly" : "Weekly";
    if (rule.every !== 1) return "Other";
    return { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" }[rule.unit];
  }

  /** The next date on or after today */
  @computed
  get nextOccurrence(): Date | null {
    if (!this.rule) return null;
    const next = firstAfter(this.rule, dayBefore(this.ledger.today));
    return next ? dateOf(next) : null;
  }
}
