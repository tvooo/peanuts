import { type CellKey, keyOf } from "./cell";

/** A value that doesn't decrypt or parse; it reads as the field's default. */
export const UNREADABLE: unique symbol = Symbol("unreadable");

export interface Entry {
  hlc: string;
  /** The parsed plaintext, or `UNREADABLE`. */
  value: unknown;
  /** The wire value of an unreadable value, to read again when a key arrives. */
  wire?: string;
}

export interface Change {
  cells: CellKey[];
  /** Spaces removed as a whole. */
  dropped: string[];
}

/** Cells as snapshots hold them: space, record, field, then clock and value, or clock, null and wire value. */
export type Dump = Record<
  string,
  Record<string, Record<string, [string, unknown] | [string, null, string]>>
>;

type Records = Map<string, Map<string, Entry>>;

/** Merged cells in memory, with their values decrypted. Merging itself happens in storage. */
export class Replica {
  private spaces = new Map<string, Records>();
  /** Keys of unreadable cells, which are few. */
  private unreadableKeys = new Map<string, CellKey>();
  private listeners = new Set<(change: Change) => void>();
  private depth = 0;
  private pending: Change = { cells: [], dropped: [] };

  put(k: CellKey, e: Entry) {
    let records = this.spaces.get(k.space);
    if (!records) {
      records = new Map();
      this.spaces.set(k.space, records);
    }
    let fields = records.get(k.record);
    if (!fields) {
      fields = new Map();
      records.set(k.record, fields);
    }
    fields.set(k.field, e);
    if (e.value === UNREADABLE) this.unreadableKeys.set(keyOf(k), k);
    else if (this.unreadableKeys.size) this.unreadableKeys.delete(keyOf(k));
    this.pending.cells.push({ space: k.space, record: k.record, field: k.field });
    this.notify();
  }

  get(k: CellKey): Entry | undefined {
    return this.spaces.get(k.space)?.get(k.record)?.get(k.field);
  }

  /** The parsed value of a cell; undefined if absent or unreadable. */
  value(k: CellKey): unknown {
    const v = this.get(k)?.value;
    return v === UNREADABLE ? undefined : v;
  }

  /** A record's fields. */
  record(space: string, record: string): ReadonlyMap<string, Entry> | undefined {
    return this.spaces.get(space)?.get(record);
  }

  has(space: string, record: string) {
    return this.spaces.get(space)?.has(record) ?? false;
  }

  dropSpace(space: string) {
    if (!this.spaces.delete(space)) return;
    for (const [key, k] of this.unreadableKeys)
      if (k.space === space) this.unreadableKeys.delete(key);
    this.pending.dropped.push(space);
    this.notify();
  }

  spaceIds() {
    return [...this.spaces.keys()];
  }

  /** Record IDs in a space, optionally only those with a type prefix such as `t`. */
  *recordIds(space: string, prefix?: string): Generator<string> {
    const start = prefix === undefined ? "" : `${prefix}_`;
    for (const id of this.spaces.get(space)?.keys() ?? []) if (id.startsWith(start)) yield id;
  }

  /** Cells whose values are unreadable. */
  unreadable(): [CellKey, Entry][] {
    return [...this.unreadableKeys.values()].flatMap((k) => {
      const e = this.get(k);
      return e ? [[k, e] as [CellKey, Entry]] : [];
    });
  }

  *cells(): Generator<[CellKey, Entry]> {
    for (const [space, records] of this.spaces)
      for (const [record, fields] of records)
        for (const [field, e] of fields) yield [{ space, record, field }, e];
  }

  /** Adds a snapshot's cells, without telling listeners: for loading. */
  fill(dump: Dump) {
    for (const space in dump) {
      let records = this.spaces.get(space);
      if (!records) {
        records = new Map();
        this.spaces.set(space, records);
      }
      const recordsIn = dump[space] ?? {};
      for (const record in recordsIn) {
        const fields = new Map<string, Entry>();
        const fieldsIn = recordsIn[record] ?? {};
        for (const field in fieldsIn) {
          const [hlc, value, wire] = fieldsIn[field] as [string, unknown, string?];
          if (wire === undefined) fields.set(field, { hlc, value });
          else {
            fields.set(field, { hlc, value: UNREADABLE, wire });
            this.unreadableKeys.set(keyOf({ space, record, field }), { space, record, field });
          }
        }
        records.set(record, fields);
      }
    }
  }

  dump(): Dump {
    const dump: Dump = {};
    for (const [space, records] of this.spaces) {
      const recordsOut: Dump[string] = {};
      for (const [record, fields] of records) {
        const fieldsOut: Dump[string][string] = {};
        for (const [field, e] of fields)
          fieldsOut[field] =
            e.value === UNREADABLE ? [e.hlc, null, e.wire ?? ""] : [e.hlc, e.value];
        recordsOut[record] = fieldsOut;
      }
      dump[space] = recordsOut;
    }
    return dump;
  }

  /** Calls a listener after each change, or once per batch. Returns its removal. */
  subscribe = (listener: (change: Change) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Makes changes that listeners see as one. */
  batch<T>(fn: () => T): T {
    this.depth++;
    try {
      return fn();
    } finally {
      this.depth--;
      this.notify();
    }
  }

  private notify() {
    const change = this.pending;
    if (this.depth || (!change.cells.length && !change.dropped.length)) return;
    this.pending = { cells: [], dropped: [] };
    for (const listener of [...this.listeners]) listener(change);
  }
}
