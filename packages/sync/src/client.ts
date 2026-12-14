import { assertWritable, type Cell, type CellKey, keyOf, wins } from "./cell";
import {
  type Clock,
  clockOf,
  formatHlc,
  later,
  MIN_HLC,
  needsRestamp,
  observe,
  offsetFor,
  tick,
} from "./clock";
import { isPlainRecord, type KeyRing, keyIdOf, open, seal } from "./crypto";
import { type Entry, Replica, UNREADABLE } from "./replica";
import { openSnapshot, sealSnapshot } from "./snapshot";
import type { Meta, SpaceInfo, Storage, Tx } from "./storage";
import { encode, utf8Length } from "./text";

export interface SyncRequest {
  protocol: 1;
  database: string | null;
  push: Cell[];
  cursors: Record<string, number>;
}
export interface SyncResponse {
  database: string;
  serverTime: number;
  spaces: SpaceInfo[];
  cells: (Cell & { seq: number })[];
  cursors: Record<string, number>;
  more: boolean;
}
export interface SyncError {
  error: string;
  serverTime?: number;
  database?: string;
}

/** Sends one request; rejects on network failure. */
export type Transport = (
  request: SyncRequest
) => Promise<{ status: number; body: SyncResponse | SyncError }>;

export interface SyncResult {
  ok: boolean;
  /** Error code, or `network`. */
  error?: string;
  /** Worth retrying later without user action. */
  retry?: boolean;
}

/** What an action writes to a cell; the clock is added. */
export type Write = CellKey & { value: unknown };

/** What one storage transaction changed, for other tabs. */
export interface StorageChange {
  cells: CellKey[];
  dropped: string[];
  version: number;
}

/** A cell as stored, and as the replica holds it. */
interface Item {
  cell: Cell;
  entry: Entry;
}

/** The greatest version up to which every change is applied, from this tab and others. */
class Applied {
  private above = new Set<number>();

  constructor(public version: number) {}

  add(v: number) {
    if (v <= this.version) return;
    this.above.add(v);
    while (this.above.delete(this.version + 1)) this.version++;
  }
}

export interface ClientOptions {
  storage: Storage;
  transport: Transport;
  keys: KeyRing;
  now?: () => number;
  /** Runs syncs one at a time across tabs, e.g. with a Web Lock. */
  lock?: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Whether to delete spaces to which access was lost, if a restore may be the cause. */
  confirmDiscard?: (spaces: SpaceInfo[]) => Promise<boolean>;
  /** What a transaction changed in storage, so that other tabs can be told. */
  onChange?: (change: StorageChange) => void;
  /** Records to generate, such as due occurrences: written with the minimal clock where the record has no cell. */
  generate?: (replica: Replica) => Write[];
  /** Registers a space with `POST /spaces`; rejects on network failure. */
  registerSpace?: (space: string) => Promise<{ status: number; body: unknown }>;
  /** Runs after each sync that reached the server, holding the lock; returns whether it wrote. */
  afterSync?: () => Promise<boolean>;
  /** `set` or `generate` wrote cells, which a sync should push. */
  onEdit?: () => void;
}

const PUSH_CELLS = 500;
const PUSH_BYTES = 3 * 1024 * 1024;

export class Client {
  readonly replica = new Replica();
  private now: () => number;
  private lock: <T>(fn: () => Promise<T>) => Promise<T>;
  private syncing: Promise<SyncResult> | null = null;
  private pushLimit = PUSH_CELLS;
  private applied = new Applied(0);
  private unsavedCells = 0;

  constructor(private options: ClientOptions) {
    this.now = options.now ?? Date.now;
    this.lock = options.lock ?? ((fn) => fn());
  }

  /** Loads the replica from the snapshot and the cells written since, or from all cells. Call before anything else. */
  async load() {
    const { storage } = this.options;
    const read = (fromSnapshot: boolean) =>
      storage.transaction(async (tx) => {
        const snapshot = fromSnapshot ? await tx.snapshot() : undefined;
        const cells = snapshot ? await tx.changedSince(snapshot.version) : await tx.all();
        return { snapshot, cells, latest: await tx.latest() };
      });
    let { snapshot, cells, latest } = await read(true);
    const dump = snapshot && (await openSnapshot(await storage.deviceKey(), snapshot));
    if (snapshot && !dump) ({ cells, latest } = await read(false));
    this.replica.batch(() => {
      if (dump) this.replica.fill(dump);
      // Key records first, so that the cells they unlock decrypt
      for (const c of cells) if (isPlainRecord(c.record)) this.put(this.read(c));
      for (const c of cells) if (!isPlainRecord(c.record)) this.put(this.read(c));
    });
    this.applied = new Applied(latest);
    this.unsavedCells = cells.length;
    if (dump) this.rekey();
  }

  /** Cells decrypted or written since the snapshot was saved. */
  get unsaved() {
    return this.unsavedCells;
  }

  /** Saves what the replica holds as the snapshot that the next load starts from. */
  async saveSnapshot() {
    const version = this.applied.version;
    const counted = this.unsavedCells;
    const cells = this.replica.dump();
    const snapshot = await sealSnapshot(await this.options.storage.deviceKey(), version, cells);
    await this.options.storage.transaction((tx) => tx.setSnapshot(snapshot));
    this.unsavedCells -= counted;
  }

  meta() {
    return this.options.storage.transaction((tx) => tx.meta());
  }

  /** Writes cells as one user action, with one tick. `register` names a space created by it. */
  async set(writes: Write[], { register }: { register?: string } = {}): Promise<Cell[]> {
    if (new Set(writes.map(keyOf)).size < writes.length)
      throw new Error("an action writes each cell once");
    const { won, version } = await this.options.storage.transaction(async (tx) => {
      const meta = await tx.meta();
      const last = tick(meta.last, this.now() + meta.offset);
      const hlc = formatHlc(last, meta.node);
      const items = writes.map((w) => this.seal(w, hlc));
      const toRegister = register ? [...new Set([...meta.register, register])] : meta.register;
      await tx.setMeta({ ...meta, last, register: toRegister });
      return this.write(tx, items);
    });
    this.show(won, [], version);
    if (won.length) this.options.onEdit?.();
    return won.map((i) => i.cell);
  }

  /** Writes what `generate` gives for records that have no cell. */
  async generate(): Promise<Cell[]> {
    const writes = this.options.generate?.(this.replica) ?? [];
    if (!writes.length) return [];
    const { won, version } = await this.options.storage.transaction(async (tx) => {
      const fresh: Item[] = [];
      const exists = new Map<string, boolean>();
      for (const w of writes) {
        const record = `${w.space}/${w.record}`;
        if (!exists.has(record)) exists.set(record, await tx.hasRecord(w.space, w.record));
        if (!exists.get(record)) fresh.push(this.seal(w, MIN_HLC));
      }
      return this.write(tx, fresh);
    });
    this.show(won, [], version);
    if (won.length) this.options.onEdit?.();
    return won.map((i) => i.cell);
  }

  /** Applies a change another tab made to storage. */
  async apply(change: StorageChange) {
    const cells = await this.options.storage.transaction((tx) =>
      Promise.all(change.cells.map((k) => tx.get(k)))
    );
    this.replica.batch(() => {
      for (const s of change.dropped) this.replica.dropSpace(s);
      for (const c of cells) if (c) this.put(this.read(c));
    });
    this.applied.add(change.version);
    this.unsavedCells += cells.length;
    if (cells.some((c) => c && unlocks(c.record))) this.rekey();
  }

  /** Reads cells again that didn't decrypt, such as after a key arrived. */
  rekey() {
    this.replica.batch(() => {
      for (const [key, e] of this.replica.unreadable()) {
        if (e.wire === undefined) continue;
        const item = this.read({ ...key, value: e.wire, hlc: e.hlc });
        if (item.entry.value === UNREADABLE) continue;
        this.put(item);
        this.unsavedCells++;
      }
    });
  }

  /** Pushes and pulls until done, then generates, and pushes again if that wrote anything. */
  sync(): Promise<SyncResult> {
    this.syncing ??= this.lock(() => this.syncAll()).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async syncAll(): Promise<SyncResult> {
    const result = await this.exchange();
    const wrote = result.ok && (await this.options.afterSync?.());
    const generated = await this.generate();
    return result.ok && (wrote || generated.length) ? this.exchange() : result;
  }

  /** Encrypts a write with the space's current key, inside the transaction that ticked `hlc`. */
  private seal({ space, record, field, value }: Write, hlc: string): Item {
    const text = encode(value);
    const cell: Cell = { space, record, field, value: text, hlc };
    if (!isPlainRecord(record)) {
      const key = this.options.keys.current(space);
      if (!key) throw new Error(`no key for ${space}`);
      cell.value = seal(cell, key);
    }
    assertWritable(cell);
    return { cell, entry: { hlc, value: JSON.parse(text) } };
  }

  private read(cell: Cell): Item {
    const unreadable = { cell, entry: { hlc: cell.hlc, value: UNREADABLE, wire: cell.value } };
    const text = isPlainRecord(cell.record) ? cell.value : open(cell, this.options.keys);
    if (text === undefined) return unreadable;
    try {
      return { cell, entry: { hlc: cell.hlc, value: JSON.parse(text) } };
    } catch {
      return unreadable;
    }
  }

  private put({ cell, entry }: Item) {
    this.replica.put(cell, entry);
  }

  /** The same plaintext under another clock, with the key it had. */
  private reseal(c: Cell, hlc: string): Cell {
    if (isPlainRecord(c.record)) return { ...c, hlc };
    const id = keyIdOf(c.value);
    const bytes = id && this.options.keys.get(id, c.space);
    const text = open(c, this.options.keys);
    if (!id || !bytes || text === undefined) throw new Error(`can't re-encrypt ${keyOf(c)}`);
    return { ...c, hlc, value: seal({ ...c, hlc, value: text }, { id, bytes }) };
  }

  /** Merges items into storage and the outbox; returns those that won, and the transaction's version if any did. */
  private async write(tx: Tx, items: Item[]) {
    const won: Item[] = [];
    for (const item of items) {
      const c = item.cell;
      if (!wins(c, await tx.get(c))) continue;
      await tx.put(c);
      await tx.enqueue({ space: c.space, record: c.record, field: c.field, hlc: c.hlc });
      won.push(item);
    }
    return { won, version: won.length ? await tx.version() : undefined };
  }

  /** Shows what a transaction of this tab changed in storage, and tells the others. */
  private show(items: Item[], dropped: string[], version: number | undefined) {
    this.replica.batch(() => {
      for (const s of dropped) this.replica.dropSpace(s);
      for (const item of items) this.put(item);
    });
    // Cells read before the records that unlock them
    if (items.some((i) => unlocks(i.cell.record))) this.rekey();
    if (version === undefined) return;
    this.applied.add(version);
    this.unsavedCells += items.length;
    const cells = items.map(({ cell: { space, record, field } }) => ({ space, record, field }));
    this.options.onChange?.({ cells, dropped, version });
  }

  private async exchange(): Promise<SyncResult> {
    for (let attempt = 0; attempt < 5; ) {
      const step = await this.step();
      if (step === "done") return { ok: true };
      if (step === "again") continue;
      if (step.error === "clock_ahead") {
        if (!(await this.restamp())) break;
        attempt++;
        continue;
      }
      if (step.error === "database_changed" && step.database) {
        await this.adopt(step.database);
        attempt++;
        continue;
      }
      if (step.error === "too_large" && this.pushLimit > 1) {
        this.pushLimit = Math.ceil(this.pushLimit / 2);
        continue;
      }
      return {
        ok: false,
        error: step.error,
        retry: step.error === "network" || step.error === "slow_down",
      };
    }
    return { ok: false, error: "network", retry: true };
  }

  /** One push and pull, after registering spaces. */
  private async step(): Promise<"done" | "again" | SyncError> {
    const failed = await this.registerSpaces();
    if (failed) return failed;
    const request = await this.options.storage.transaction(async (tx): Promise<SyncRequest> => {
      const meta = await tx.meta();
      return {
        protocol: 1,
        database: meta.database,
        push: await this.pushable(tx, meta),
        cursors: meta.cursors,
      };
    });
    const answer = await this.send(request);
    if ("error" in answer) return answer;
    const pending = await this.receive(request, answer);
    return answer.more || pending ? "again" : "done";
  }

  /**
   * Registers spaces created here, and all local ones before the first sync, which were made
   * here too (docs/sync.md §5). A space that's taken stays local.
   */
  private async registerSpaces(): Promise<SyncError | undefined> {
    const { registerSpace } = this.options;
    if (!registerSpace) return undefined;
    const meta = await this.meta();
    const listed = new Set(writable(meta));
    const local = meta.database === null ? this.replica.spaceIds() : [];
    for (const space of new Set([...meta.register, ...local])) {
      if (listed.has(space)) {
        await this.registered(space, false);
        continue;
      }
      let answer: Awaited<ReturnType<typeof registerSpace>>;
      try {
        answer = await registerSpace(space);
      } catch {
        return { error: "network" };
      }
      const body = answer.body as Partial<SyncError>;
      if (answer.status === 200 || body.error === "space_taken") {
        await this.registered(space, answer.status === 200);
        continue;
      }
      if (answer.status >= 500 || typeof body.error !== "string") return { error: "network" };
      return body as SyncError;
    }
    return undefined;
  }

  /** Takes a space off the list to register; if `granted`, lets its cells be pushed. */
  private registered(space: string, granted: boolean) {
    return this.options.storage.transaction(async (tx) => {
      const meta = await tx.meta();
      const info: SpaceInfo = { id: space, name: "", personal: false, access: "write" };
      const spaces = meta.spaces.filter((s) => s.id !== space);
      await tx.setMeta({
        ...meta,
        register: meta.register.filter((s) => s !== space),
        spaces: granted ? [...spaces, info] : meta.spaces,
      });
    });
  }

  /** Sends a request and takes the clock offset from its answer. */
  private async send(request: SyncRequest): Promise<SyncResponse | SyncError> {
    let answer: Awaited<ReturnType<Transport>>;
    try {
      answer = await this.options.transport(request);
    } catch {
      return { error: "network" };
    }
    const { status, body } = answer;
    if (typeof body.serverTime === "number") {
      const offset = offsetFor(this.now(), body.serverTime);
      await this.options.storage.transaction(async (tx) =>
        tx.setMeta({ ...(await tx.meta()), offset })
      );
    }
    if (status === 200) return body as SyncResponse;
    if (status >= 500) return { error: "network" };
    return body as SyncError;
  }

  private async pushable(tx: Tx, meta: Meta): Promise<Cell[]> {
    const cells: Cell[] = [];
    let bytes = 0;
    const held = heldSpaces(meta);
    for (const e of await tx.outbox()) {
      if (held(e.space)) continue;
      const cell = await tx.get(e);
      if (!cell) continue;
      bytes += utf8Length(JSON.stringify(cell));
      if (cells.length && bytes > PUSH_BYTES) break;
      cells.push(cell);
      if (cells.length === this.pushLimit) break;
    }
    return cells;
  }

  /** Applies a page. Returns whether cells remain to be pushed. */
  private async receive(request: SyncRequest, page: SyncResponse): Promise<boolean> {
    const lost = page.spaces.filter((s) => s.access === "none");
    const before = await this.meta();
    let discard = true;
    const asked = lost.filter(
      (s) => !before.kept.includes(s.id) && this.replica.spaceIds().includes(s.id)
    );
    if (before.afterRestore && asked.length)
      discard = (await this.options.confirmDiscard?.(asked)) ?? false;

    const changed: Cell[] = [];
    const dropped: string[] = [];
    const local = this.replica.spaceIds();
    const { pending, version } = await this.options.storage.transaction(async (tx) => {
      const meta = await tx.meta();
      const cursors = { ...meta.cursors, ...page.cursors };
      let last = meta.last;
      for (const { space, record, field, value, hlc } of page.cells) {
        const cell = { space, record, field, value, hlc };
        last = observe(last, hlc);
        if (!wins(cell, await tx.get(cell))) continue;
        await tx.put(cell);
        await tx.dequeue(cell);
        changed.push(cell);
      }
      const accepted = new Set(page.spaces.filter((s) => s.access === "write").map((s) => s.id));
      const outbox = new Map((await tx.outbox()).map((e) => [keyOf(e), e.hlc]));
      for (const c of request.push) {
        if (accepted.has(c.space) && outbox.get(keyOf(c)) === c.hlc) await tx.dequeue(c);
      }

      const listed = new Set(page.spaces.map((s) => s.id));
      const register = meta.afterRestore
        ? [...new Set([...meta.register, ...local.filter((s) => !listed.has(s))])]
        : meta.register;
      const kept = new Set(meta.kept.filter((id) => !accepted.has(id)));
      for (const s of lost) {
        if (kept.has(s.id)) continue;
        if (meta.afterRestore && asked.includes(s) && !discard) {
          kept.add(s.id);
          continue;
        }
        await tx.dropSpace(s.id);
        delete cursors[s.id];
        dropped.push(s.id);
      }
      const next: Meta = {
        ...meta,
        last,
        database: page.database,
        cursors,
        spaces: page.spaces,
        kept: [...kept],
        afterRestore: meta.afterRestore && page.more,
        register,
      };
      await tx.setMeta(next);
      // Even if it lists no spaces, a response says what's writable
      const held = heldSpaces(next, true);
      return {
        pending:
          (this.options.registerSpace !== undefined && register.length > 0) ||
          (await tx.outbox()).some((e) => !held(e.space)),
        version: changed.length || dropped.length ? await tx.version() : undefined,
      };
    });
    const shown = changed.filter((c) => !dropped.includes(c.space)).map((c) => this.read(c));
    this.show(shown, dropped, version);
    return pending;
  }

  /** Re-stamps and re-encrypts cells that are ahead of the server's clock. */
  private async restamp(): Promise<boolean> {
    let greatest: Clock = [0, 0];
    let cursors: Record<string, number> = {};
    for (let more = true; more; ) {
      const meta = await this.meta();
      const request: SyncRequest = { protocol: 1, database: meta.database, push: [], cursors };
      const answer = await this.send(request);
      if ("error" in answer) return false;
      for (const c of answer.cells) greatest = observe(greatest, c.hlc);
      await this.receive(request, answer);
      cursors = { ...cursors, ...answer.cursors };
      more = answer.more;
    }
    const { items, version } = await this.options.storage.transaction(async (tx) => {
      const meta = await tx.meta();
      const queued = new Map<string, Cell>();
      for (const e of await tx.outbox()) {
        const c = await tx.get(e);
        if (c) queued.set(keyOf(c), c);
      }
      const { last, cells } = restampCells(
        [...queued.values()],
        meta.node,
        greatest,
        this.now() + meta.offset
      );
      const items: Item[] = [];
      for (const { hlc, ...key } of cells) {
        const c = this.reseal(queued.get(keyOf(key)) as Cell, hlc);
        await tx.put(c);
        await tx.reclock(c, c.hlc);
        items.push(this.read(c));
      }
      await tx.setMeta({ ...meta, last });
      return { items, version: items.length ? await tx.version() : undefined };
    });
    this.show(items, [], version);
    return true;
  }

  /** Starts over with a restored database. */
  private async adopt(database: string) {
    await this.options.storage.transaction(async (tx) => {
      const meta = await tx.meta();
      await tx.setMeta({ ...meta, database, cursors: {}, afterRestore: true });
      const queued = new Set((await tx.outbox()).map(keyOf));
      for (const c of await tx.all()) {
        if (!queued.has(keyOf(c)))
          await tx.enqueue({ space: c.space, record: c.record, field: c.field, hlc: c.hlc });
      }
    });
  }
}

/** Key, member and verification records: changing them may unlock cells (docs/sync.md §8). */
const unlocks = (record: string) =>
  record.startsWith("k_") || record.startsWith("u_") || record.startsWith("v_");

export const writable = (meta: Meta) =>
  meta.spaces.filter((s) => s.access === "write").map((s) => s.id);

/** Spaces whose cells stay in the outbox: known not to be writable. */
const heldSpaces = (meta: Meta, known = meta.spaces.length > 0) => {
  const write = new Set(writable(meta));
  return (space: string) => known && !write.has(space);
};

/** Maps the clocks of outbox cells that are too far ahead to new ticks, keeping their order. */
export function restampCells(
  outbox: Cell[],
  node: string,
  greatestPulled: Clock,
  serverTime: number
) {
  const taken = outbox.filter((c) => needsRestamp(c.hlc, node, serverTime));
  let last = greatestPulled;
  for (const c of outbox) if (!taken.includes(c)) last = later(last, clockOf(c.hlc));
  const clocks = new Map<string, string>();
  for (const hlc of [...new Set(taken.map((c) => c.hlc))].sort()) {
    last = tick(last, serverTime);
    clocks.set(hlc, formatHlc(last, node));
  }
  return { last, cells: taken.map((c) => ({ ...c, hlc: clocks.get(c.hlc) as string })) };
}
