import { expect, test } from "vitest";
import {
  Client,
  encodeKey,
  fingerprintOf,
  LedgerKeys,
  MemoryStorage,
  newDeviceKey,
  newIdentity,
  newLedgerKey,
  newSpace,
  storeIdentity,
  unlockIdentity,
  unwrapKey,
  wrapKey,
} from "../src/index";

const offline = async () => {
  throw new Error("offline");
};

test("a stored identity unlocks only with its device key", async () => {
  const me = newIdentity();
  const deviceKey = await newDeviceKey();
  const stored = await storeIdentity(deviceKey, me, 1);
  expect(stored.publicKey).toBe(encodeKey(me.publicKey));
  const unlocked = await unlockIdentity(deviceKey, stored);
  expect(unlocked?.fingerprint).toBe(me.fingerprint);
  expect(unlocked?.privateKey).toEqual(me.privateKey);
  expect(await unlockIdentity(await newDeviceKey(), stored)).toBeUndefined();
  expect(await unlockIdentity(deviceKey, { ...stored, publicKey: "x" })).toBeUndefined();
});

test("a wrapped key opens only for its recipient, from its sender, in its space", () => {
  const alice = newIdentity();
  const bob = newIdentity();
  const space = newSpace();
  const { key } = newLedgerKey(space, alice, 1);
  const wrap = wrapKey(space, key, alice, bob);
  expect(wrap.from).toBe(alice.fingerprint);
  expect(unwrapKey(space, key.id, wrap, bob, alice.publicKey)).toEqual(key.bytes);
  expect(unwrapKey(newSpace(), key.id, wrap, bob, alice.publicKey)).toBeUndefined();
  expect(unwrapKey(space, key.id, wrap, alice, bob.publicKey)).toBeUndefined();
  expect(unwrapKey(space, key.id, wrap, bob, newIdentity().publicKey)).toBeUndefined();
  expect(fingerprintOf(alice.publicKey)).toMatch(/^[0-9a-f]{32}$/);
});

async function ledger(me = newIdentity()) {
  const keys = new LedgerKeys(me);
  const storage = new MemoryStorage();
  const client = new Client({ storage, transport: offline, keys });
  keys.watch(client.replica);
  const space = newSpace();
  const { key, writes } = newLedgerKey(space, me, 5);
  keys.add(space, key, 5);
  await client.set([...writes, { space, record: "ledger", field: "name", value: "Home" }]);
  return { me, keys, storage, client, space, key };
}

test("a new ledger's key reads back from its records after a reload", async () => {
  const { me, storage, client, space, key } = await ledger();
  expect(client.replica.value({ space, record: `u_${me.fingerprint}`, field: "publicKey" })).toBe(
    encodeKey(me.publicKey)
  );
  const keys = new LedgerKeys(me);
  const again = new Client({ storage, transport: offline, keys });
  keys.watch(again.replica);
  await again.load();
  expect(again.replica.value({ space, record: "ledger", field: "name" })).toBe("Home");
  expect(again.replica.unreadable()).toEqual([]);
  expect(keys.current(space)?.id).toBe(key.id);
});

test("writers use the greatest (created, ID) of the keys they hold", async () => {
  const { me, keys, client, space, key } = await ledger();
  const later = newLedgerKey(space, me, 9);
  await client.set(later.writes);
  expect(keys.current(space)?.id).toBe(later.key.id);
  const earlier = newLedgerKey(space, me, 1);
  await client.set(earlier.writes);
  expect(keys.current(space)?.id).toBe(later.key.id);
  expect(keys.get(key.id)).toEqual(key.bytes);
});

test("a wrap from someone untrusted is ignored", async () => {
  const { space, client, keys, key } = await ledger();
  const stranger = newIdentity();
  const me = newIdentity();
  const theirs = newLedgerKey(space, stranger, 50);
  const forMe = wrapKey(space, theirs.key, stranger, me);
  await client.set([
    ...theirs.writes,
    { space, record: `k_${theirs.key.id}`, field: `to_${me.fingerprint}`, value: forMe },
  ]);
  const mine = new LedgerKeys(me);
  mine.watch(client.replica);
  expect(mine.get(theirs.key.id)).toBeUndefined();
  const trusting = new LedgerKeys(me, (f) => f === stranger.fingerprint);
  trusting.watch(client.replica);
  expect(trusting.get(theirs.key.id)).toEqual(theirs.key.bytes);
  // Not wrapped for the creator: they keep writing with their own
  expect(keys.current(space)?.id).toBe(key.id);
});
