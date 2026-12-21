import { expect, test } from "vitest";
import {
  type Cell,
  Client,
  type KeyRing,
  MemoryKeyRing,
  MemoryStorage,
  newId,
  newKey,
  type SyncRequest,
  type SyncResponse,
  seal,
  type Transport,
} from "../src/index";

const space = `s_${"1".repeat(32)}`;
const other = `s_${"2".repeat(32)}`;
const key = newKey();
const ring = () => {
  const keys = new MemoryKeyRing();
  keys.add(space, key);
  keys.add(other, key);
  return keys;
};
const offline: Transport = async () => {
  throw new Error("offline");
};

async function client(storage: MemoryStorage, transport = offline, keys: KeyRing = ring()) {
  const c = new Client({ storage, keys, transport, now: () => 1000000 });
  await c.load();
  return c;
}
const note = (record: string, value: string, s = space) => ({
  space: s,
  record,
  field: "note",
  value,
});
const read = (c: Client, record: string, s = space) =>
  c.replica.value({ space: s, record, field: "note" });

test("a load starts from the snapshot, and decrypts only records written since", async () => {
  const storage = new MemoryStorage();
  const one = await client(storage);
  const [a, b, c] = [newId("t"), newId("t"), newId("t")];
  await one.set([note(a, "rent"), note(b, "food")]);
  await one.saveSnapshot();
  expect(one.unsaved).toBe(0);
  await one.set([note(c, "fuel")]);
  const two = await client(storage);
  expect([read(two, a), read(two, b), read(two, c)]).toEqual(["rent", "food", "fuel"]);
  expect(two.unsaved).toBe(1);
});

test("a snapshot that doesn't decrypt is ignored", async () => {
  const storage = new MemoryStorage();
  const one = await client(storage);
  const a = newId("t");
  await one.set([note(a, "rent")]);
  await storage.transaction((tx) =>
    tx.setSnapshot({ version: 9, iv: new Uint8Array(12), data: new Uint8Array(40) })
  );
  const two = await client(storage);
  expect(read(two, a)).toBe("rent");
  expect(two.unsaved).toBe(1);
});

test("a snapshot from a tab that missed changes of another still loads them", async () => {
  const storage = new MemoryStorage();
  const one = await client(storage);
  const two = await client(storage);
  const [a, b] = [newId("t"), newId("t")];
  // `one` isn't told about this change.
  await two.set([note(a, "theirs")]);
  await one.set([note(b, "mine")]);
  await one.saveSnapshot();
  const three = await client(storage);
  expect([read(three, a), read(three, b)]).toEqual(["theirs", "mine"]);
  expect(three.unsaved).toBe(2);
});

test("a space dropped after a tab's snapshot isn't loaded from it", async () => {
  const storage = new MemoryStorage();
  const page = (request: SyncRequest): SyncResponse => ({
    database: "d".repeat(32),
    serverTime: 1000000,
    spaces: [
      { id: space, name: "", personal: false, access: "write" },
      { id: other, name: "", personal: false, access: "none" },
    ],
    cells: [],
    cursors: request.cursors,
    more: false,
  });
  const one = await client(storage);
  const a = newId("t");
  await one.set([note(a, "kept"), note(newId("t"), "lost", other)]);
  const two = await client(storage, async (request) => ({ status: 200, body: page(request) }));
  await two.sync();
  // `one` still holds the dropped space.
  await one.saveSnapshot();
  const three = await client(storage);
  expect(three.replica.spaceIds()).toEqual([space]);
  expect(read(three, a)).toBe("kept");
});

test("values in the snapshot that didn't decrypt are read once the key is there", async () => {
  const storage = new MemoryStorage();
  const later = newKey();
  const a = newId("t");
  const cell: Cell = { ...note(a, '"later"'), hlc: "0000001000000-0000-ffffffffffffffff" };
  const pulled = { ...cell, value: seal(cell, later) };
  const one = await client(storage, async (request) => ({
    status: 200,
    body: {
      database: "d".repeat(32),
      serverTime: 1000000,
      spaces: [{ id: space, name: "", personal: false, access: "write" }],
      cells: [{ ...pulled, seq: 1 }],
      cursors: request.cursors,
      more: false,
    },
  }));
  await one.sync();
  expect(read(one, a)).toBeUndefined();
  await one.saveSnapshot();
  const keys = ring();
  keys.add(space, later);
  const two = await client(storage, offline, keys);
  expect(read(two, a)).toBe("later");
});
