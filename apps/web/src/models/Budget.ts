import { derivedId } from "@peanuts/sync";
import { computed, observable } from "mobx";
import type { Balance } from "@/utils/types";
import { type Fields, flag, link, orderKey, type Read, text } from "./fields";
import type { Goal } from "./Goal";
import { Model } from "./Model";

/** The inflow envelope, "Ready to Assign" */
export const INFLOW_ID = derivedId("b", "inflow");

/** An envelope */
export class Budget extends Model {
  static readonly defaults: Fields = {
    name: "",
    group: null,
    order: null,
    note: "",
    archived: false,
    favorite: false,
  };

  @observable
  accessor name: string = "";

  @observable
  accessor isArchived: boolean = false;

  @observable
  accessor isFavorited: boolean = false;

  balance: Balance = 0;

  @observable
  accessor budgetCategory: BudgetCategory | null = null;

  /** Within the group */
  @observable
  accessor order: string | null = null;

  @observable
  accessor note: string = "";

  private groupId: string | null = null;

  get prefix() {
    return "b";
  }

  get defaults() {
    return Budget.defaults;
  }

  get isToBeBudgeted(): boolean {
    return this.id === INFLOW_ID;
  }

  toFields(): Fields {
    return {
      name: this.name,
      group: this.budgetCategory?.id ?? null,
      order: this.order,
      note: this.note,
      archived: this.isArchived,
      favorite: this.isFavorited,
    };
  }

  load(read: Read) {
    this.name = text(read("name"));
    this.groupId = link(read("group"), "g");
    this.order = orderKey(read("order"));
    this.note = text(read("note"));
    this.isArchived = flag(read("archived"));
    this.isFavorited = flag(read("favorite"));
  }

  resolve() {
    this.budgetCategory = this.ledger.getBudgetCategoryByID(this.groupId);
  }

  setName(name: string) {
    this.change((b) => {
      b.name = name;
    });
  }

  setIsArchived(archived: boolean) {
    this.change((b) => {
      b.isArchived = archived;
    });
  }

  setIsFavorited(value: boolean) {
    this.change((b) => {
      b.isFavorited = value;
    });
  }

  setNote(note: string) {
    this.change((b) => {
      b.note = note;
    });
  }

  setBudgetCategory(category: BudgetCategory | null) {
    if (category === this.budgetCategory) return;
    this.ledger.moveBudget(this, { lastIn: category });
  }

  get currentBalance(): Balance {
    return this.balance;
  }

  @computed
  get goal(): Goal | null {
    return this.ledger.goals.find((g) => g.budget?.id === this.id && !g.isArchived) || null;
  }
}

/** An envelope group */
export class BudgetCategory extends Model {
  static readonly defaults: Fields = { name: "", order: null };

  @observable
  accessor name: string = "";

  @observable
  accessor order: string | null = null;

  get prefix() {
    return "g";
  }

  get defaults() {
    return BudgetCategory.defaults;
  }

  toFields(): Fields {
    return { name: this.name, order: this.order };
  }

  load(read: Read) {
    this.name = text(read("name"));
    this.order = orderKey(read("order"));
  }

  setName(name: string) {
    this.change((c) => {
      c.name = name;
    });
  }
}
