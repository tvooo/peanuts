import { type DBSchema, type IDBPDatabase, type IDBPTransaction, openDB } from "idb";
import { type Cell, type CellKey, keyOf } from "./cell";
import {
  emptyMeta,
  type Meta,
  newDeviceKey,
  type OutboxEntry,
  type Storage,
  type StoredSnapshot,
  type Tx,
} from "./storage";

const VERSION = 1;

interface Row {
  space: string;
  record: string;
  fields: Record<string, { value: string; hlc: string }>;
  /** The version of the transaction that last wrote it. */
  version: number;
}

interface Schema extends DBSchema {
  /** One row per record. */
  records: { key: [string, string]; value: Row; indexes: { byVersion: number } };
  /** Keys ascend in insertion order. */
  outbox: { key: number; value: OutboxEntry };
  meta: {
    key: "meta" | "latest" | "droppedAt" | "snapshot" | "deviceKey";
    value: Meta | number | StoredSnapshot | CryptoKey;
  };
}

type Stores = ["records", "outbox", "meta"];
type IdbTx = IDBPTransaction<Schema, Stores, "readwrite">;
const STORES: Stores = ["records", "outbox", "meta"];

const rowKey = (space: string, record: string) => `${space}/${record}`;
const inSpace = (space: string) => IDBKeyRange.bound([space], [space, []]);

/** Cells in IndexedDB, as stored and sent: encrypted. */
export class IdbStorage implements Storage {
  private key: Promise<CryptoKey> | undefined;

  private constructor(private db: IDBPDatabase<Schema>) {}

  deviceKey() {
    this.key ??= (async () => {
      const stored = await this.db.get("meta", "deviceKey");
      if (stored) return stored as CryptoKey;
      const made = await newDeviceKey();
      // Another tab may have made one meanwhile.
      const tx = this.db.transaction("meta", "readwrite");
      const first = (await tx.store.get("deviceKey")) as CryptoKey | undefined;
      if (!first) await tx.store.put(made, "deviceKey");
      await tx.done;
      return first ?? made;
    })();
    return this.key;
  }

  /** `onClosed` is called when another tab needs a newer schema, or the browser closed the database. */
  static async open(name: string, onClosed: () => void = () => {}): Promise<IdbStorage> {
    const db: IDBPDatabase<Schema> = await openDB<Schema>(name, VERSION, {
      upgrade(db, from) {
        // Add one step per version.
        if (from < 1) {
          db.createObjectStore("records", { keyPath: ["space", "record"] }).createIndex(
            "byVersion",
            "version"
          );
          db.createObjectStore("outbox");
          db.createObjectStore("meta");
        }
      },
      blocking() {
        db.close();
        onClosed();
      },
      terminated: onClosed,
    });
    const tx = db.transaction("meta", "readwrite");
    if (!(await tx.store.get("meta"))) await tx.store.put(emptyMeta(), "meta");
    await tx.done;
    return new IdbStorage(db);
  }

  close() {
    this.db.close();
  }

  /** IndexedDB runs overlapping read-write transactions one after another, across tabs. */
  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const idb = this.db.transaction(STORES, "readwrite");
    const tx = new RecordTx(idb);
    try {
      const result = await fn(tx);
      await tx.flush();
      await idb.done;
      return result;
    } catch (e) {
      idb.done.catch(() => {});
      try {
        idb.abort();
      } catch {
        // It has already ended.
      }
      throw e;
    }
  }
}

function cellsOf(rows: Row[]): Cell[] {
  const cells: Cell[] = [];
  for (const { space, record, fields } of rows) {
    for (const field in fields) {
      const { value, hlc } = fields[field]!;
      cells.push({ space, record, field, value, hlc });
    }
  }
  return cells;
}

/** Reads each row once, and writes changed rows when the transaction ends. */
class RecordTx implements Tx {
  private rows = new Map<string, Row | null>();
  private taken: Promise<number> | undefined;
  private dirty = new Set<string>();
  private queue: {
    keys: Map<string, number>;
    entries: Map<number, OutboxEntry>;
    next: number;
  } | null = null;

  constructor(private idb: IdbTx) {}

  private async row(space: string, record: string): Promise<Row | null> {
    const key = rowKey(space, record);
    const known = this.rows.get(key);
    if (known !== undefined) return known;
    const stored = (await this.idb.objectStore("records").get([space, record])) ?? null;
    // A parallel read may have come first, and been changed since.
    const now = this.rows.get(key);
    if (now !== undefined) return now;
    this.rows.set(key, stored);
    return stored;
  }

  async get({ space, record, field }: CellKey): Promise<Cell | undefined> {
    const cell = (await this.row(space, record))?.fields[field];
    return cell && { space, record, field, ...cell };
  }

  async hasRecord(space: string, record: string) {
    return (await this.row(space, record)) !== null;
  }

  async all(): Promise<Cell[]> {
    await this.flush();
    return cellsOf(await this.idb.objectStore("records").getAll());
  }

  async put({ space, record, field, value, hlc }: Cell) {
    const version = await this.version();
    let row = await this.row(space, record);
    if (!row) {
      row = { space, record, fields: {}, version };
      this.rows.set(rowKey(space, record), row);
    }
    row.fields[field] = { value, hlc };
    row.version = version;
    this.dirty.add(rowKey(space, record));
  }

  version() {
    this.taken ??= (async () => {
      const meta = this.idb.objectStore("meta");
      const version = (((await meta.get("latest")) as number | undefined) ?? 0) + 1;
      await meta.put(version, "latest");
      return version;
    })();
    return this.taken;
  }

  async latest() {
    if (this.taken) return this.taken;
    return ((await this.idb.objectStore("meta").get("latest")) as number | undefined) ?? 0;
  }

  async changedSince(version: number): Promise<Cell[]> {
    await this.flush();
    const rows = await this.idb
      .objectStore("records")
      .index("byVersion")
      .getAll(IDBKeyRange.lowerBound(version, true));
    return cellsOf(rows);
  }

  async snapshot() {
    return (await this.idb.objectStore("meta").get("snapshot")) as StoredSnapshot | undefined;
  }

  async setSnapshot(snapshot: StoredSnapshot) {
    const meta = this.idb.objectStore("meta");
    const [stored, droppedAt] = await Promise.all([meta.get("snapshot"), meta.get("droppedAt")]);
    const newer = snapshot.version > ((stored as StoredSnapshot | undefined)?.version ?? -1);
    if (newer && snapshot.version >= ((droppedAt as number | undefined) ?? 0))
      await meta.put(snapshot, "snapshot");
  }

  async dropSpace(space: string) {
    const version = await this.version();
    const meta = this.idb.objectStore("meta");
    await Promise.all([meta.put(version, "droppedAt"), meta.delete("snapshot")]);
    for (const [key, row] of this.rows) {
      if (!row || row.space !== space) continue;
      this.rows.set(key, null);
      this.dirty.delete(key);
    }
    await this.idb.objectStore("records").delete(inSpace(space));
    const { entries } = await this.loadOutbox();
    for (const e of [...entries.values()]) if (e.space === space) await this.dequeue(e);
  }

  private async loadOutbox() {
    if (this.queue) return this.queue;
    const store = this.idb.objectStore("outbox");
    const [keys, entries] = await Promise.all([store.getAllKeys(), store.getAll()]);
    this.queue ??= {
      keys: new Map(entries.map((e, i) => [keyOf(e), keys[i]!])),
      entries: new Map(entries.map((e, i) => [keys[i]!, e])),
      next: (keys.at(-1) ?? 0) + 1,
    };
    return this.queue;
  }

  async outbox() {
    return [...(await this.loadOutbox()).entries.values()];
  }

  async enqueue(entry: OutboxEntry) {
    await this.dequeue(entry);
    const queue = await this.loadOutbox();
    const key = queue.next++;
    queue.keys.set(keyOf(entry), key);
    queue.entries.set(key, entry);
    await this.idb.objectStore("outbox").add(entry, key);
  }

  async reclock(cell: CellKey, hlc: string) {
    const queue = await this.loadOutbox();
    const key = queue.keys.get(keyOf(cell));
    if (key === undefined) return;
    const entry = { ...queue.entries.get(key)!, hlc };
    queue.entries.set(key, entry);
    await this.idb.objectStore("outbox").put(entry, key);
  }

  async dequeue(cell: CellKey) {
    const queue = await this.loadOutbox();
    const key = queue.keys.get(keyOf(cell));
    if (key === undefined) return;
    queue.keys.delete(keyOf(cell));
    queue.entries.delete(key);
    await this.idb.objectStore("outbox").delete(key);
  }

  async meta() {
    const meta = (await this.idb.objectStore("meta").get("meta")) as Meta;
    // Older stored meta lacks `register`
    return { ...meta, register: meta.register ?? [] };
  }

  async setMeta(meta: Meta) {
    await this.idb.objectStore("meta").put(meta, "meta");
  }

  async flush() {
    const store = this.idb.objectStore("records");
    const rows = [...this.dirty].map((key) => this.rows.get(key)!);
    this.dirty.clear();
    await Promise.all(rows.map((row) => store.put(row)));
  }
}
