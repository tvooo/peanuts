import { newId } from "@peanuts/sync";
import { observable } from "mobx";
import type { Fields, Read } from "./fields";
import type { Ledger } from "./Ledger";

const prefixOf = (model: Model) => model.prefix;

export interface ModelConstructorArgs {
  id: string | null;
  ledger: Ledger;
}

/**
 * A record of a ledger (docs/sync.md §9.2), or a draft of one. The ledger loads live records
 * from their cells; changes go through `Ledger.change`, `add` and `remove`.
 */
export abstract class Model {
  readonly id: string;

  ledger: Ledger;

  /** When the record was made, ms; null for a draft */
  @observable
  accessor created: number | null = null;

  constructor({ id, ledger }: ModelConstructorArgs) {
    this.id = id ?? newId(prefixOf(this));
    this.ledger = ledger;
  }

  /** The record type's ID prefix */
  abstract get prefix(): string;

  /** Field defaults: an absent cell reads as these */
  abstract get defaults(): Fields;

  /** The record's cell values, links as IDs */
  abstract toFields(): Fields;

  /** Sets values from the record's cells; links wait for `resolve` */
  abstract load(read: Read): void;

  /** Sets links from the IDs `load` read: null unless that record is live */
  resolve(): void {}

  /** Changes this record as one action; a draft just changes */
  change(fn: (self: this) => void) {
    this.ledger.change(this, fn);
  }
}
