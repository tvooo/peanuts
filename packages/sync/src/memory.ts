import { type Cell, type CellKey, keyOf, sameKey } from "./cell";
import {
  emptyMeta,
  type Meta,
  newDeviceKey,
  type OutboxEntry,
  type Storage,
  type StoredSnapshot,
  type Tx,
} from "./storage";

const recordKey = (space: string, record: string) => `${space}/${record}`;

/** In-memory storage. */
export class MemoryStorage implements Storage {
  private cells = new Map<string, Cell>();
  /** Version per record. */
  private stamps = new Map<string, number>();
  private outbox: OutboxEntry[] = [];
  private meta: Meta = emptyMeta();
  private latest = 0;
  private droppedAt = 0;
  private snapshot: StoredSnapshot | undefined;
  private key: Promise<CryptoKey> | undefined;
  private tail: Promise<unknown> = Promise.resolve();

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const run = this.tail.then(() => this.run(fn));
    this.tail = run.catch(() => {});
    return run;
  }

  deviceKey() {
    this.key ??= newDeviceKey();
    return this.key;
  }

  private async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const undo: (() => void)[] = [];
    const before = {
      outbox: this.outbox,
      meta: this.meta,
      latest: this.latest,
      droppedAt: this.droppedAt,
      snapshot: this.snapshot,
    };
    let taken: number | undefined;
    const version = () => {
      if (taken === undefined) taken = ++this.latest;
      return taken;
    };
    const set = (key: string, cell: Cell | undefined) => {
      const old = this.cells.get(key);
      undo.push(() => (old ? this.cells.set(key, old) : this.cells.delete(key)));
      if (cell) this.cells.set(key, cell);
      else this.cells.delete(key);
    };
    const stamp = (key: string, v: number | undefined) => {
      const old = this.stamps.get(key);
      undo.push(() => (old === undefined ? this.stamps.delete(key) : this.stamps.set(key, old)));
      if (v === undefined) this.stamps.delete(key);
      else this.stamps.set(key, v);
    };
    const tx: Tx = {
      get: async (k) => this.cells.get(keyOf(k)),
      hasRecord: async (space, record) => this.stamps.has(recordKey(space, record)),
      all: async () => [...this.cells.values()],
      put: async (c) => {
        set(keyOf(c), c);
        stamp(recordKey(c.space, c.record), version());
      },
      dropSpace: async (space) => {
        for (const [key, c] of [...this.cells]) {
          if (c.space !== space) continue;
          set(key, undefined);
          stamp(recordKey(c.space, c.record), undefined);
        }
        this.outbox = this.outbox.filter((e) => e.space !== space);
        this.droppedAt = version();
        this.snapshot = undefined;
      },
      version: async () => version(),
      latest: async () => this.latest,
      changedSince: async (v) => {
        const records = new Set<string>();
        for (const [key, at] of this.stamps) if (at > v) records.add(key);
        return [...this.cells.values()].filter((c) => records.has(recordKey(c.space, c.record)));
      },
      snapshot: async () => this.snapshot,
      setSnapshot: async (s) => {
        if (s.version > (this.snapshot?.version ?? -1) && s.version >= this.droppedAt)
          this.snapshot = s;
      },
      outbox: async () => [...this.outbox],
      enqueue: async (e) => {
        this.outbox = [...this.outbox.filter((o) => !sameKey(o, e)), e];
      },
      reclock: async (k, hlc) => {
        this.outbox = this.outbox.map((o) => (sameKey(o, k) ? { ...o, hlc } : o));
      },
      dequeue: async (k: CellKey) => {
        this.outbox = this.outbox.filter((o) => !sameKey(o, k));
      },
      meta: async () => structuredClone(this.meta),
      setMeta: async (m) => {
        this.meta = structuredClone(m);
      },
    };
    try {
      return await fn(tx);
    } catch (e) {
      for (const step of undo.reverse()) step();
      Object.assign(this, before);
      throw e;
    }
  }
}
