import type { Cell, CellKey } from "./cell";
import { newNode } from "./cell";
import type { Clock } from "./clock";
import type { Person } from "./http";
import type { DeviceSealed } from "./identity";
import type { StoredIdentity } from "./keys";

export interface SpaceInfo {
  id: string;
  name: string;
  personal: boolean;
  access: "write" | "none";
}

export interface OutboxEntry extends CellKey {
  hlc: string;
}

export interface Meta {
  node: string;
  last: Clock;
  offset: number;
  database: string | null;
  cursors: Record<string, number>;
  /** As in the last response. */
  spaces: SpaceInfo[];
  /** The database changed, and losing access since then needs an answer from the user. */
  afterRestore: boolean;
  /** Spaces without access that the user chose to keep. */
  kept: string[];
  /** Spaces to register with `/spaces` before their cells are pushed. */
  register: string[];
  /** The person the server's token is for, as pairing said. */
  paired?: Person;
  /** The person whose data this device holds: the first it paired as. */
  owner?: Person;
  /** This device's identity, kept here until and after it reaches the personal space. */
  identity?: StoredIdentity;
  /** The recovery key, under the device key, until the user confirms they stored it. */
  recovery?: DeviceSealed;
}

export const emptyMeta = (): Meta => ({
  node: newNode(),
  last: [0, 0],
  offset: 0,
  database: null,
  cursors: {},
  spaces: [],
  afterRestore: false,
  kept: [],
  register: [],
});

/** The snapshot as stored: encrypted (docs/sync.md §7.1). */
export interface StoredSnapshot {
  version: number;
  iv: Uint8Array;
  data: Uint8Array;
}

/** Within a transaction, await nothing but its own methods. */
export interface Tx {
  get(key: CellKey): Promise<Cell | undefined>;
  hasRecord(space: string, record: string): Promise<boolean>;
  all(): Promise<Cell[]>;
  /** Takes the transaction's version, and stamps the record with it. */
  put(cell: Cell): Promise<void>;
  /** Removes a space's cells and outbox entries and discards the snapshot; takes the transaction's version. */
  dropSpace(space: string): Promise<void>;
  /** The version this transaction takes, if it takes one; the first call takes it. */
  version(): Promise<number>;
  /** The greatest version taken. */
  latest(): Promise<number>;
  /** Cells of records stamped after a version. */
  changedSince(version: number): Promise<Cell[]>;
  snapshot(): Promise<StoredSnapshot | undefined>;
  /** Stores a snapshot unless the stored one is as new, or a space was dropped after its version. */
  setSnapshot(snapshot: StoredSnapshot): Promise<void>;
  /** In insertion order. */
  outbox(): Promise<OutboxEntry[]>;
  /** Adds an entry at the end, moving it there if its key is present. */
  enqueue(entry: OutboxEntry): Promise<void>;
  /** Changes an entry's clock in place. */
  reclock(key: CellKey, hlc: string): Promise<void>;
  dequeue(key: CellKey): Promise<void>;
  meta(): Promise<Meta>;
  setMeta(meta: Meta): Promise<void>;
}

/** Transactions are atomic and run one after another, across all tabs. */
export interface Storage {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** The device's own AES-GCM key, which never leaves it; made on first use. */
  deviceKey(): Promise<CryptoKey>;
}

export const newDeviceKey = () =>
  crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
