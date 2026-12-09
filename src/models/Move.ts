import { startOfMonth } from "date-fns";
import { observable } from "mobx";
import { deserializeDate, serializeDate } from "@/utils/dateSerialize";
import type { Amount } from "@/utils/types";
import type { Budget } from "./Budget";
import type { Ledger } from "./Ledger";
import { Model } from "./Model";

/** Money moved between two envelopes for a budget month; "To be budgeted" is one of them when assigning */
export class Move extends Model {
  @observable
  accessor from: Budget | null = null;

  @observable
  accessor to: Budget | null = null;

  /** Positive */
  @observable
  accessor amount: Amount = 0;

  /** First day of the month the money counts for */
  @observable
  accessor month: Date = startOfMonth(new Date());

  /** When the move was made */
  @observable
  accessor createdAt: Date = new Date();

  @observable
  accessor note: string = "";

  static fromJSON(json: any, ledger: Ledger): Move {
    const move = new Move({ id: json.id, ledger });
    move.from = ledger.getBudgetByIdFast(json.from_budget_id) || null;
    move.to = ledger.getBudgetByIdFast(json.to_budget_id) || null;
    move.amount = json.amount;
    move.month = deserializeDate(json.month);
    move.createdAt = new Date(json.created_at);
    move.note = json.note ?? "";
    return move;
  }

  toJSON() {
    return {
      id: this.id,
      from_budget_id: this.from?.id ?? null,
      to_budget_id: this.to?.id ?? null,
      amount: this.amount,
      month: serializeDate(this.month),
      created_at: this.createdAt.toISOString(),
      note: this.note,
    };
  }

  /** What `budget` gains from this move: the amount in, its negative out, else 0 */
  amountFor(budget: Budget): Amount {
    if (this.to === budget) return this.amount;
    if (this.from === budget) return -this.amount;
    return 0;
  }

  /** The envelope at the other end, seen from `budget` */
  otherThan(budget: Budget): Budget | null {
    return this.to === budget ? this.from : this.to;
  }
}
