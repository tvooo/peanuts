import { computed, observable } from "mobx";
import type { Balance } from "@/utils/types";
import { type Fields, flag, oneOf, orderKey, type Read, text } from "./fields";
import { Model } from "./Model";

const TYPES = ["budget", "tracking"] as const;

export class Account extends Model {
  static readonly defaults: Fields = { name: "", type: "budget", archived: false, order: null };

  @observable
  accessor name: string = "";

  @observable
  accessor type: "budget" | "tracking" = "budget";

  @observable
  accessor archived: boolean = false;

  @observable
  accessor order: string | null = null;

  get prefix() {
    return "a";
  }

  get defaults() {
    return Account.defaults;
  }

  toFields(): Fields {
    return { name: this.name, type: this.type, archived: this.archived, order: this.order };
  }

  load(read: Read) {
    this.name = text(read("name"));
    this.type = oneOf(read("type"), TYPES, "budget");
    this.archived = flag(read("archived"));
    this.order = orderKey(read("order"));
  }

  @computed
  get balance(): Balance {
    return this.ledger.getAccountBalance(this);
  }

  @computed
  get currentBalance(): Balance {
    return this.balance;
  }

  @computed
  get clearedBalance(): Balance {
    return this.ledger.getClearedAccountBalance(this);
  }

  @computed
  get unclearedBalance(): Balance {
    return this.balance - this.clearedBalance;
  }

  @computed
  get uncategorizedTransactionCount(): number {
    return this.ledger.transactions.filter(
      (t) => t.account === this && t.hasMissingCategory && !t.isBlank
    ).length;
  }
}
