import { expect, test } from "vitest";
import {
  approvalRecord,
  Client,
  encodeKey,
  fingerprintOf,
  LedgerKeys,
  MemoryStorage,
  newDeviceKey,
  newIdentity,
  newLedgerKey,
  newSpace,
  newSpaceKey,
  open,
  personalKey,
  seal,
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

test("a wrapped key opens only for its recipient, from its sender, in its space, as dated", () => {
  const alice = newIdentity();
  const bob = newIdentity();
  const space = newSpace();
  const { key } = newSpaceKey(space, alice, 1, [bob.fingerprint]);
  const wrap = wrapKey(space, key, alice, bob);
  expect(wrap.from).toBe(alice.fingerprint);
  expect(unwrapKey(space, key, wrap, bob, alice.publicKey)).toEqual(key.bytes);
  expect(unwrapKey(newSpace(), key, wrap, bob, alice.publicKey)).toBeUndefined();
  expect(unwrapKey(space, key, wrap, alice, bob.publicKey)).toBeUndefined();
  expect(unwrapKey(space, key, wrap, bob, newIdentity().publicKey)).toBeUndefined();
  expect(unwrapKey(space, { ...key, created: 2 }, wrap, bob, alice.publicKey)).toBeUndefined();
  expect(unwrapKey(space, { ...key, excludes: [] }, wrap, bob, alice.publicKey)).toBeUndefined();
  expect(fingerprintOf(alice.publicKey)).toMatch(/^[0-9a-f]{32}$/);
});

async function ledger(me = newIdentity()) {
  const keys = new LedgerKeys(me);
  const storage = new MemoryStorage();
  const client = new Client({ storage, transport: offline, keys });
  keys.watch(client.replica);
  const space = newSpace();
  const { key, writes } = newLedgerKey(space, me, 5);
  keys.add(space, key);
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
  expect(keys.get(key.id, space)).toEqual(key.bytes);
});

test("a key whose `created` was changed doesn't open, so it can't become current", async () => {
  const { me, keys, client, space, key, storage } = await ledger();
  const later = newSpaceKey(space, me, 9);
  await client.set(later.writes);
  expect(keys.current(space)?.id).toBe(later.key.id);
  // As a server would serve it, to make devices write with the old key
  await client.set([{ space, record: `k_${key.id}`, field: "created", value: 99 }]);
  expect(keys.current(space)?.id).toBe(later.key.id);
  const fresh = new LedgerKeys(me);
  const again = new Client({ storage, transport: offline, keys: fresh });
  fresh.watch(again.replica);
  await again.load();
  expect(fresh.get(key.id, space)).toBeUndefined();
  expect(fresh.current(space)?.id).toBe(later.key.id);
});

test("a wrap counts from a verified person approved for the ledger, whose key leads unless they're removed", async () => {
  const { space, client, keys, key, me } = await ledger();
  const stranger = newIdentity();
  const theirs = newSpaceKey(space, stranger, 50);
  await client.set([
    ...theirs.writes,
    {
      space,
      record: `k_${theirs.key.id}`,
      field: `to_${me.fingerprint}`,
      value: wrapKey(space, theirs.key, stranger, me),
    },
  ]);
  expect(keys.get(theirs.key.id, space)).toBeUndefined();
  expect(keys.current(space)?.id).toBe(key.id);

  const personal = newSpace();
  keys.setPersonal(personal);
  const record = `v_${stranger.fingerprint}`;
  await client.set([
    { space: personal, record, field: "publicKey", value: encodeKey(stranger.publicKey) },
  ]);
  expect(keys.get(theirs.key.id, space)).toBeUndefined();
  // Approved for another ledger only
  const elsewhere = approvalRecord(newSpace(), stranger.fingerprint);
  await client.set([{ space: personal, record: elsewhere, field: "created", value: 1 }]);
  expect(keys.get(theirs.key.id, space)).toBeUndefined();

  const approval = approvalRecord(space, stranger.fingerprint);
  await client.set([{ space: personal, record: approval, field: "created", value: 1 }]);
  expect(keys.get(theirs.key.id, space)).toEqual(theirs.key.bytes);
  expect(keys.current(space)?.id).toBe(theirs.key.id);

  expect(keys.toWrap(space)).toHaveLength(2);

  await client.set([{ space, record: `u_${stranger.fingerprint}`, field: "removed", value: 60 }]);
  expect(keys.current(space)?.id).toBe(key.id);
  expect(keys.get(theirs.key.id, space)).toEqual(theirs.key.bytes);
  // Read, but not passed on: it's later than the current key
  expect(keys.toWrap(space).map((k) => k.id)).toEqual([key.id]);
  expect(keys.latest(space)).toBe(50);
});

test("a verification whose public key doesn't match its fingerprint counts for nothing", async () => {
  const { space, client, keys, me } = await ledger();
  const stranger = newIdentity();
  const theirs = newSpaceKey(space, stranger, 50);
  const personal = newSpace();
  keys.setPersonal(personal);
  await client.set([
    ...theirs.writes,
    {
      space,
      record: `k_${theirs.key.id}`,
      field: `to_${me.fingerprint}`,
      value: wrapKey(space, theirs.key, stranger, me),
    },
    {
      space: personal,
      record: `v_${stranger.fingerprint}`,
      field: "publicKey",
      value: encodeKey(newIdentity().publicKey),
    },
    {
      space: personal,
      record: approvalRecord(space, stranger.fingerprint),
      field: "created",
      value: 1,
    },
  ]);
  expect(keys.verifiedKey(stranger.fingerprint)).toBeUndefined();
  expect(keys.get(theirs.key.id, space)).toBeUndefined();
});

test("the personal space takes only the personal key, and keys only open their own space", async () => {
  const { keys, key, space, me } = await ledger();
  const personal = newSpace();
  keys.setPersonal(personal);
  expect(keys.current(personal)).toEqual(personalKey(me));
  expect(personalKey(me).id).toMatch(/^[0-9a-f]{32}$/);
  const hlc = "1796169600000-0000-aaaaaaaaaaaaaaaa";
  const forged = { space: personal, record: "v_x", field: "name", value: '"Eve"', hlc };
  expect(open({ ...forged, value: seal(forged, key) }, keys)).toBeUndefined();
  const moved = { space: newSpace(), record: "ledger", field: "name", value: '"Home"', hlc };
  expect(open({ ...moved, value: seal(moved, key) }, keys)).toBeUndefined();
  const kept = { ...moved, space };
  expect(open({ ...kept, value: seal(kept, key) }, keys)).toBe('"Home"');
});
