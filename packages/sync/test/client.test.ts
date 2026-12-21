import { expect, test } from "vitest";
import {
  type Cell,
  Client,
  compareBytes,
  isOrderKey,
  keyIdOf,
  MemoryKeyRing,
  MemoryStorage,
  MIN_HLC,
  newId,
  newKey,
  open,
  orderAt,
  type SyncRequest,
  type SyncResponse,
  seal,
  type Write,
} from "../src/index";

const space = `s_${"1".repeat(32)}`;
const record = newId("t");
const key = newKey();
const page = (request: SyncRequest, cells: Cell[] = []): SyncResponse => ({
  database: "d".repeat(32),
  serverTime: 1000000,
  spaces: [{ id: space, name: "x", personal: false, access: "write" }],
  cells: cells.map((c, i) => ({ ...c, seq: i + 1 })),
  cursors: request.cursors,
  more: false,
});
const personal = { id: `s_${"9".repeat(32)}`, name: "", personal: true, access: "write" as const };
const date = (value: string): Write[] => [{ space, record, field: "date", value }];
const outbox = (storage: MemoryStorage) => storage.transaction((tx) => tx.outbox());
const stored = (storage: MemoryStorage) => storage.transaction((tx) => tx.all());

function setup(
  answer: (
    request: SyncRequest,
    client: Client
  ) => Promise<{ status: number; body: SyncResponse | { error: string } }> = async (request) => ({
    status: 200,
    body: page(request),
  }),
  options: {
    now?: () => number;
    generate?: () => Write[];
    registerSpace?: (space: string) => Promise<{ status: number; body: unknown }>;
  } = {}
) {
  const storage = new MemoryStorage();
  const keys = new MemoryKeyRing();
  keys.add(space, key);
  const requests: SyncRequest[] = [];
  const client: Client = new Client({
    storage,
    keys,
    now: options.now ?? (() => 1000000),
    generate: options.generate,
    registerSpace: options.registerSpace,
    transport: async (request) => {
      requests.push(request);
      return answer(request, client);
    },
  });
  return { storage, keys, client, requests };
}

/** A cell as another device would write it. */
const remote = (field: string, value: unknown, hlc: string): Cell => {
  const cell = { space, record, field, value: JSON.stringify(value), hlc };
  return { ...cell, value: seal(cell, key) };
};

test("an edit made while a push is under way is pushed next", async () => {
  let edited = false;
  const { client, requests, storage } = setup(async (request, c) => {
    if (!edited) {
      edited = true;
      await c.set(date("2026-12-02"));
    }
    return { status: 200, body: page(request) };
  });
  await client.set(date("2026-12-01"));
  expect(await client.sync()).toEqual({ ok: true });
  expect(requests.flatMap((r) => r.push.map((c) => open(c, keyring())))).toEqual([
    '"2026-12-01"',
    '"2026-12-02"',
  ]);
  expect(await outbox(storage)).toEqual([]);
});

const keyring = () => {
  const keys = new MemoryKeyRing();
  keys.add(space, key);
  return keys;
};

test("an edit beats cells seen from a faster clock", async () => {
  const seen = remote("date", "2026-01-01", "0000001200000-0005-ffffffffffffffff");
  const { client } = setup(async (request) => ({ status: 200, body: page(request, [seen]) }));
  await client.sync();
  const [written] = await client.set(date("2026-12-01"));
  expect(written?.hlc.slice(0, 18)).toBe("0000001200000-0006");
});

test("a pulled cell that wins leaves the outbox, and reads decrypted", async () => {
  const seen = remote("date", "2026-01-01", "0000001200000-0000-ffffffffffffffff");
  const { client, storage } = setup(async (request) => ({
    status: 200,
    body: page(request, [seen]),
  }));
  await client.set(date("2025-12-31"));
  await client.sync();
  expect(client.replica.value({ space, record, field: "date" })).toBe("2026-01-01");
  expect(await outbox(storage)).toEqual([]);
});

test("a refused action changes nothing", async () => {
  const { client, storage } = setup();
  const before = await client.meta();
  const long = { space, record, field: "note", value: "x".repeat(49000) };
  await expect(client.set([...date("2026-12-01"), long])).rejects.toThrow();
  await expect(client.set([...date("2026-12-01"), ...date("2026-12-02")])).rejects.toThrow();
  expect(await client.meta()).toEqual(before);
  expect(await outbox(storage)).toEqual([]);
  expect(client.replica.has(space, record)).toBe(false);
});

test("too_large sends fewer cells", async () => {
  const { client, requests, storage } = setup(async (request) =>
    request.push.length > 2
      ? { status: 413, body: { error: "too_large" } }
      : { status: 200, body: page(request) }
  );
  for (let i = 0; i < 5; i++)
    await client.set([{ space, record: newId("t"), field: "amount", value: i }]);
  for (let i = 0; i < 20 && (await outbox(storage)).length; i++) await client.sync();
  expect(requests.filter((r) => r.push.length > 2).length).toBeGreaterThan(0);
  expect(await outbox(storage)).toEqual([]);
});

test("unpaired surrogates are replaced", async () => {
  const { client } = setup();
  await client.set([{ space, record, field: "note", value: "a\ud800b\u{1f600}" }]);
  expect(client.replica.value({ space, record, field: "note" })).toBe("a�b\u{1f600}");
});

test("values are stored and sent encrypted, under the space's current key", async () => {
  const { client, storage, keys, requests } = setup();
  await client.set([{ space, record, field: "note", value: "groceries" }]);
  const later = newKey();
  keys.add(space, later, 1);
  await client.set([{ space, record: newId("t"), field: "note", value: "rent" }]);
  const cells = await stored(storage);
  expect(cells.map((c) => keyIdOf(c.value))).toEqual([key.id, later.id]);
  expect(cells.some((c) => c.value.includes("groceries") || c.value.includes("rent"))).toBe(false);
  await client.sync();
  expect(requests[0]?.push).toEqual(cells);
});

test("key records are stored as they are", async () => {
  const { client, storage } = setup();
  const member = `u_${"a".repeat(32)}`;
  await client.set([{ space, record: member, field: "publicKey", value: "abc" }]);
  expect((await stored(storage))[0]?.value).toBe('"abc"');
  expect(client.replica.value({ space, record: member, field: "publicKey" })).toBe("abc");
});

test("a value is bound to its cell and clock", () => {
  const cell = {
    space,
    record,
    field: "note",
    value: '"x"',
    hlc: "0000001000000-0000-aaaaaaaaaaaaaaaa",
  };
  const value = seal(cell, key);
  const keys = keyring();
  expect(open({ ...cell, value }, keys)).toBe('"x"');
  expect(open({ ...cell, value, field: "payee" }, keys)).toBeUndefined();
  expect(open({ ...cell, value, record: newId("t") }, keys)).toBeUndefined();
  expect(
    open({ ...cell, value, hlc: "0000001000001-0000-aaaaaaaaaaaaaaaa" }, keys)
  ).toBeUndefined();
  expect(open({ ...cell, value: `${value.slice(0, -2)}AA` }, keys)).toBeUndefined();
});

test("a value under an unknown key reads as absent until the key arrives", async () => {
  const other = newKey();
  const cell = {
    space,
    record,
    field: "note",
    value: '"later"',
    hlc: "0000001200000-0000-ffffffffffffffff",
  };
  const pulled = { ...cell, value: seal(cell, other) };
  const { client, keys } = setup(async (request) => ({
    status: 200,
    body: page(request, [pulled]),
  }));
  await client.sync();
  expect(client.replica.has(space, record)).toBe(true);
  expect(client.replica.value({ space, record, field: "note" })).toBeUndefined();
  keys.add(space, other);
  client.rekey();
  expect(client.replica.value({ space, record, field: "note" })).toBe("later");
});

test("re-stamped cells are encrypted again for their new clock", async () => {
  const now = 2000000000000;
  let refused = false;
  const { client, storage } = setup(
    async (request) => {
      if (request.push.length && !refused) {
        refused = true;
        return { status: 409, body: { error: "clock_ahead", serverTime: 1000000000000 } as never };
      }
      return { status: 200, body: { ...page(request), serverTime: 1000000000000 } };
    },
    { now: () => now }
  );
  await client.set(date("2026-12-01"));
  expect(await client.sync()).toEqual({ ok: true });
  const [cell] = await stored(storage);
  expect(cell?.hlc.startsWith("1000000000000")).toBe(true);
  expect(open(cell as Cell, keyring())).toBe('"2026-12-01"');
  expect(client.replica.value({ space, record, field: "date" })).toBe("2026-12-01");
});

test("generated records are written with the minimal clock where the record has no cell", async () => {
  const fresh = newId("t");
  const { client, storage } = setup(undefined, {
    generate: () => [
      { space, record, field: "date", value: "2026-12-31" },
      { space, record: fresh, field: "date", value: "2026-12-31" },
    ],
  });
  await client.set(date("2026-12-01"));
  await client.sync();
  const cells = await stored(storage);
  expect(cells.map((c) => [c.record, c.hlc === MIN_HLC])).toEqual([
    [record, false],
    [fresh, true],
  ]);
  expect(client.replica.value({ space, record: fresh, field: "date" })).toBe("2026-12-31");
});

test("listeners see a batch as one change", async () => {
  const { client } = setup();
  const changes: number[] = [];
  client.replica.subscribe((change) => changes.push(change.cells.length));
  await client.set([...date("2026-12-01"), { space, record, field: "amount", value: 5 }]);
  expect(changes).toEqual([2]);
});

test("orderAt makes room with the fewest new keys", () => {
  const keys: (string | null)[][] = [
    [],
    ["a0"],
    ["a0", "a1"],
    ["a0", "a0", "a1"],
    ["a0", null, null],
    [null, null],
    ["a0", "a0", "a0"],
  ];
  for (const list of keys) {
    for (let index = 0; index <= list.length; index++) {
      const r = orderAt(
        list.map((key, item) => ({ item, key })),
        index
      );
      const now = [...list];
      for (const s of r.siblings) now[s.item] = s.key;
      now.splice(index, 0, r.key);
      // The item sorts strictly between its neighbours.
      for (const k of [now[index - 1], now[index + 1]])
        if (typeof k === "string") expect(isOrderKey(k)).toBe(true);
      if (index > 0) expect(compareBytes(now[index - 1] as string, r.key)).toBe(-1);
      if (index < list.length) expect(compareBytes(r.key, now[index + 1] as string)).toBe(-1);
      // Shown order is kept.
      const filled = now.map((k) => k ?? "~");
      expect([...filled].sort(compareBytes)).toEqual(filled);
    }
  }
  expect(
    orderAt(
      [
        { item: 0, key: "a0" },
        { item: 1, key: "a1" },
      ],
      1
    ).siblings
  ).toEqual([]);
});

test("spaces made here are registered before their cells are pushed", async () => {
  const log: string[] = [];
  const { client, storage } = setup(
    async (request) => {
      log.push(`sync ${request.push.length}`);
      return { status: 200, body: page(request) };
    },
    {
      registerSpace: async (id) => {
        log.push(`register ${id}`);
        return { status: 200, body: { id } };
      },
    }
  );
  // Before the first sync, every local space was made here
  await client.set(date("2026-12-01"));
  await client.sync();
  expect(log).toEqual([`register ${space}`, "sync 1"]);
  expect(await outbox(storage)).toEqual([]);
  expect((await client.meta()).register).toEqual([]);
});

test("a taken space stays local, and its cells stay in the outbox", async () => {
  const pushed: number[] = [];
  const { client, storage } = setup(
    async (request) => {
      pushed.push(request.push.length);
      return { status: 200, body: { ...page(request), spaces: [personal] } };
    },
    { registerSpace: async () => ({ status: 409, body: { error: "space_taken" } }) }
  );
  await client.set(date("2026-12-01"), { register: space });
  expect(await client.sync()).toEqual({ ok: true });
  expect(await client.sync()).toEqual({ ok: true });
  expect(pushed).toEqual([1, 0]);
  expect(await outbox(storage)).toHaveLength(1);
  expect((await client.meta()).register).toEqual([]);
});

test("after the database changed, local spaces it doesn't list are registered", async () => {
  let database = "d".repeat(32);
  let known = true;
  const registered: string[] = [];
  const { client, storage } = setup(
    async (request) => {
      if (request.database && request.database !== database)
        return { status: 409, body: { error: "database_changed", database } };
      const body = { ...page(request), database };
      return { status: 200, body: known ? body : { ...body, spaces: [personal] } };
    },
    {
      registerSpace: async (id) => {
        registered.push(id);
        known = true;
        return { status: 200, body: { id } };
      },
    }
  );
  await client.set(date("2026-12-01"));
  await client.sync();
  database = "e".repeat(32);
  known = false;
  expect(await client.sync()).toEqual({ ok: true });
  expect(registered).toEqual([space, space]);
  expect(await outbox(storage)).toEqual([]);
});

test("a failed registration is retried", async () => {
  let up = false;
  const { client } = setup(undefined, {
    registerSpace: async (id) => {
      if (!up) throw new Error("offline");
      return { status: 200, body: { id } };
    },
  });
  await client.set(date("2026-12-01"), { register: space });
  expect(await client.sync()).toEqual({ ok: false, error: "network", retry: true });
  up = true;
  expect(await client.sync()).toEqual({ ok: true });
  expect((await client.meta()).register).toEqual([]);
});
