import { computed, observable } from "mobx";
import type { Amount } from "@/utils/types";
import type { Budget } from "./Budget";
import { type Fields, flag, integer, link, oneOf, type Read } from "./fields";
import { Model } from "./Model";

export type GoalType = "monthly_assignment" | "available";

const TYPES = ["available", "monthly_assignment"] as const;

export class Goal extends Model {
  static readonly defaults: Fields = {
    envelope: null,
    type: "available",
    target: 0,
    archived: false,
  };

  @observable
  accessor type: GoalType = "available";

  @observable
  accessor targetAmount: Amount = 0;

  @observable
  accessor budget: Budget | null = null;

  @observable
  accessor isArchived: boolean = false;

  private envelopeId: string | null = null;

  get prefix() {
    return "o";
  }

  get defaults() {
    return Goal.defaults;
  }

  get createdAt(): Date {
    return new Date(this.created ?? 0);
  }

  toFields(): Fields {
    return {
      envelope: this.budget?.id ?? null,
      type: this.type,
      target: this.targetAmount,
      archived: this.isArchived,
    };
  }

  load(read: Read) {
    this.envelopeId = link(read("envelope"), "b");
    this.type = oneOf(read("type"), TYPES, "available");
    this.targetAmount = integer(read("target"));
    this.isArchived = flag(read("archived"));
  }

  resolve() {
    this.budget = this.ledger.getBudgetByID(this.envelopeId);
  }

  progressForMonth(month: Date): {
    current: Amount;
    target: Amount;
    percentage: number;
    isComplete: boolean;
  } {
    const target = this.targetAmount;
    let current = 0;
    if (this.budget) {
      if (this.type === "available") {
        current = this.ledger.budgetAvailableForMonth(this.budget, month);
      } else if (this.type === "monthly_assignment") {
        current = this.ledger.budgetAssignedForMonth(this.budget, month);
      }
    }
    // Don't let current go negative for percentage calculation
    const effectiveCurrent = Math.max(0, current);
    const percentage = target > 0 ? Math.min(100, (effectiveCurrent / target) * 100) : 0;
    const isComplete = current >= target;
    return { current, target, percentage, isComplete };
  }

  @computed
  get progress(): { current: Amount; target: Amount; percentage: number; isComplete: boolean } {
    return this.progressForMonth(new Date());
  }

  setType(type: GoalType) {
    this.change((g) => {
      g.type = type;
    });
  }

  setTargetAmount(amount: Amount) {
    this.change((g) => {
      g.targetAmount = amount;
    });
  }

  setBudget(budget: Budget | null) {
    this.change((g) => {
      g.budget = budget;
    });
  }

  setIsArchived(archived: boolean) {
    this.change((g) => {
      g.isArchived = archived;
    });
  }
}
