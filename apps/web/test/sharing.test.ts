import { newId, newSpaceKey, requestCode, wrapKey, writable } from "@peanuts/sync";
import { afterEach, beforeEach, expect, test } from "vitest";
import { addEnrollment, enrollByLink, enrollByRecovery, pendingRecovery } from "@/models/identity";
import { approve, membersOf, removeMember, verifyPerson, waitingLedgers } from "@/models/members";
import { createLedger, ledgersIn } from "@/models/session";
import { Server, TestDevice } from "./server";

let server: Server;

beforeEach(async () => {
  server = new Server();
  server.person("Tim");
  server.person("Ana");
  server.person("Cleo");
  server.person("Dan");
  await server.start();
});

afterEach(() => server.stop());

const name = (d: TestDevice, space: string, record: string) =>
  d.client.replica.value({ space, record, field: "name" });
const setName = (d: TestDevice, space: string, record: string, value: string) =>
  d.client.set([{ space, record, field: "name", value }]);
const fp = (d: TestDevice) => d.session.me.fingerprint;
const wrapFor = (d: TestDevice, space: string, keyId: string, to: TestDevice) =>
  d.client.replica.value({ space, record: `k_${keyId}`, field: `to_${fp(to)}` });
const waiting = async (d: TestDevice) =>
  waitingLedgers(d.session, writable(await d.client.meta())).map((w) => w.space);
const synced = async (...devices: TestDevice[]) => {
  for (const d of devices) expect(await d.sync()).toEqual({ ok: true });
};

/** A person's first device, paired and with their identity */
async function person(who: string) {
  const d = await new TestDevice(server, who).open();
  await d.pair(who);
  await synced(d);
  return d;
}

const verify = (d: TestDevice, other: TestDevice) =>
  verifyPerson(d.session, other.session.me.publicKey, other.name, Date.now());
/** "Give key", or "Accept" */
const give = (d: TestDevice, space: string, to: TestDevice) =>
  approve(d.session, space, fp(to), Date.now());
const member = (d: TestDevice, space: string, of: TestDevice) =>
  membersOf(d.session, space).find((m) => m.fingerprint === fp(of));

/** Another device of `d`'s person, set up with the recovery key */
async function another(d: TestDevice) {
  const code = (await pendingRecovery(d.session)) as string;
  const b = await new TestDevice(server, `${d.name} 2`).open();
  await b.pair(d.name);
  await synced(b);
  expect(await enrollByRecovery(b.session, code, Date.now())).toBe(true);
  await b.open();
  await synced(b);
  return b;
}

/** A key `d` makes in `space` and wraps for `to` */
async function key(d: TestDevice, space: string, to: TestDevice, created: number) {
  const made = newSpaceKey(space, d.session.me, created);
  const value = wrapKey(space, made.key, d.session.me, to.session.me);
  await d.client.set([
    ...made.writes,
    { space, record: `k_${made.key.id}`, field: `to_${fp(to)}`, value },
  ]);
  return made.key.id;
}

/** `from`'s ledger shared with `to`: they verify each other, `from` gives the key, `to` accepts */
async function share(from: TestDevice, space: string, to: TestDevice) {
  server.cli("access", space, to.name, "write");
  await verify(to, from);
  await verify(from, to);
  await synced(to, from);
  await give(from, space, to);
  await synced(from, to);
  await give(to, space, from);
  await synced(to);
}

/** Tim's ledger, shared with others */
async function shared(...others: TestDevice[]) {
  const tim = await person("Tim");
  const space = await createLedger(tim.session, "Home");
  await synced(tim);
  for (const other of others) await share(tim, space, other);
  return { tim, space };
}

test("a shared ledger opens once a member gives the key and the recipient accepts it", async () => {
  const tim = await person("Tim");
  const ana = await person("Ana");
  const space = await createLedger(tim.session, "Home");
  await synced(tim);
  server.cli("access", space, "Ana", "write");
  await synced(ana);
  expect(await waiting(ana)).toEqual([space]);
  expect(ledgersIn(ana.client.replica)).toEqual([]);

  await synced(tim);
  const key = tim.session.keys.current(space)?.id as string;
  expect(membersOf(tim.session, space).map((m) => [m.fingerprint, m.verified])).toEqual(
    expect.arrayContaining([
      [fp(tim), true],
      [fp(ana), false],
    ])
  );
  expect(wrapFor(tim, space, key, ana)).toBeUndefined();

  await verify(tim, ana);
  await synced(tim);
  expect(member(tim, space, ana)).toMatchObject({ verified: true, approved: false, hasKey: false });
  expect(wrapFor(tim, space, key, ana)).toBeUndefined();

  await give(tim, space, ana);
  await synced(tim, ana);
  expect(member(tim, space, ana)).toMatchObject({ approved: true, hasKey: true });
  expect(wrapFor(ana, space, key, ana)).toMatchObject({ from: fp(tim) });
  const offered = async () =>
    waitingLedgers(ana.session, writable(await ana.client.meta())).find((w) => w.space === space);
  expect(await offered()).toMatchObject({ offers: [], unverified: [fp(tim)] });
  expect(ledgersIn(ana.client.replica)).toEqual([]);

  // Verifying alone doesn't join it
  await verify(ana, tim);
  expect(await offered()).toMatchObject({ offers: [fp(tim)], unverified: [] });
  expect(ledgersIn(ana.client.replica)).toEqual([]);

  await give(ana, space, tim);
  expect(ledgersIn(ana.client.replica)).toEqual([{ space, name: "Home" }]);
  expect(await waiting(ana)).toEqual([]);
  expect(membersOf(ana.session, space).find((m) => !m.me)).toMatchObject({
    fingerprint: fp(tim),
    name: "Tim",
    verified: true,
  });

  const account = newId("a");
  await setName(ana, space, account, "Joint");
  await synced(ana, tim);
  expect(name(tim, space, account)).toBe("Joint");
  await setName(tim, space, account, "Joint checking");
  await synced(tim, ana);
  expect(name(ana, space, account)).toBe("Joint checking");
});

test("wraps are refused from unverified people, and forged member records are ignored", async () => {
  const ana = await person("Ana");
  const cleo = await person("Cleo");
  const { tim, space } = await shared(ana);
  server.cli("access", space, "Cleo", "write");
  await synced(cleo);

  // Ana gives Cleo the key; Cleo hasn't verified Ana, nor accepted
  await verify(ana, cleo);
  await give(ana, space, cleo);
  await synced(ana, cleo);
  const key = tim.session.keys.current(space)?.id as string;
  expect(wrapFor(cleo, space, key, cleo)).toMatchObject({ from: fp(ana) });
  expect(ledgersIn(cleo.client.replica)).toEqual([]);

  // A member record whose key isn't its fingerprint's
  const publicKey = cleo.client.replica.value({
    space,
    record: `u_${fp(cleo)}`,
    field: "publicKey",
  });
  await cleo.client.set([
    { space, record: `u_${"0".repeat(32)}`, field: "publicKey", value: publicKey },
  ]);
  await synced(cleo, tim);
  expect(
    membersOf(tim.session, space)
      .map((m) => m.fingerprint)
      .sort()
  ).toEqual([fp(tim), fp(ana), fp(cleo)].sort());

  await verify(cleo, ana);
  expect(ledgersIn(cleo.client.replica)).toEqual([]);
  await give(cleo, space, ana);
  expect(ledgersIn(cleo.client.replica)).toEqual([{ space, name: "Home" }]);
});

test("removing a member makes a new key, which the others get and they don't", async () => {
  const ana = await person("Ana");
  const cleo = await person("Cleo");
  const { tim, space } = await shared(ana, cleo);
  const before = newId("a");
  await setName(tim, space, before, "Before");
  await synced(tim, ana, cleo);
  expect(name(ana, space, before)).toBe("Before");

  // A key Ana dated a year ahead leads until Ana is removed
  const ahead = await key(ana, space, tim, Date.now() + 365 * 24 * 3600 * 1000);
  await synced(ana, tim, cleo);
  expect(cleo.session.keys.current(space)?.id).toBe(ahead);

  // From Tim's other device, which has the approvals of Tim's first one
  const tim2 = await another(tim);
  await removeMember(tim2.session, space, fp(ana), Date.now());
  await synced(tim2, cleo, tim);
  const rotated = tim2.session.keys.current(space)?.id as string;
  expect(rotated).not.toBe(ahead);
  expect(tim.session.keys.current(space)?.id).toBe(rotated);
  expect(cleo.session.keys.current(space)?.id).toBe(rotated);
  expect(wrapFor(tim, space, rotated, cleo)).toBeDefined();
  expect(wrapFor(tim, space, rotated, ana)).toBeUndefined();

  // Until the operator acts, Ana can still write: a later key doesn't lead, nor is passed on
  await synced(ana);
  expect(membersOf(ana.session, space).find((m) => m.me)?.removed).toBe(true);
  const later = await key(ana, space, tim, Date.now() + 2 * 365 * 24 * 3600 * 1000);
  await synced(ana, tim, cleo);
  expect(wrapFor(tim, space, later, cleo)).toBeUndefined();
  expect(tim.session.keys.current(space)?.id).toBe(rotated);
  expect(cleo.session.keys.current(space)?.id).toBe(rotated);

  // `removed: null`, as a server could serve it, changes nothing: the new key excludes Ana
  await ana.client.set([{ space, record: `u_${fp(ana)}`, field: "removed", value: null }]);
  await synced(ana);
  await tim.open();
  await synced(tim, cleo);
  expect(membersOf(tim.session, space).find((m) => m.fingerprint === fp(ana))?.removed).toBe(true);
  expect(wrapFor(cleo, space, rotated, ana)).toBeUndefined();
  expect(tim.session.keys.current(space)?.id).toBe(rotated);

  const after = newId("a");
  await setName(cleo, space, after, "After");
  await synced(cleo, ana);
  expect(name(ana, space, after)).toBeUndefined();
  expect(name(ana, space, before)).toBe("Before");

  server.cli("access", space, "Ana", "none");
  await synced(ana);
  expect(ana.client.replica.spaceIds()).not.toContain(space);
});

test("a removal's new key reaches members approved both ways, through others' devices", async () => {
  const ana = await person("Ana");
  const cleo = await person("Cleo");
  const dan = await person("Dan");
  const { tim, space } = await shared(ana, dan);
  await share(ana, space, cleo);
  await synced(cleo, tim);
  expect(member(tim, space, cleo)).toMatchObject({ approved: false, hasKey: true });

  // Tim removes Dan: Cleo gets the new key from Ana, from whom Cleo accepted it
  await removeMember(tim.session, space, fp(dan), Date.now());
  await synced(tim, ana, cleo);
  const byTim = tim.session.keys.current(space)?.id;
  expect(ana.session.keys.current(space)?.id).toBe(byTim);
  expect(cleo.session.keys.current(space)?.id).toBe(byTim);
  expect(wrapFor(cleo, space, byTim as string, cleo)).toMatchObject({ from: fp(ana) });

  // Ana removes Cleo: Tim, who gave Ana the key, accepts Ana's
  await removeMember(ana.session, space, fp(cleo), Date.now());
  await synced(ana, tim);
  const byAna = ana.session.keys.current(space)?.id;
  expect(byAna).not.toBe(byTim);
  expect(tim.session.keys.current(space)?.id).toBe(byAna);
});

test("a verified person the server adds to another ledger gets no key, nor gives one", async () => {
  const ana = await person("Ana");
  const { tim } = await shared(ana);
  const other = await createLedger(tim.session, "Private");
  await synced(tim);
  const original = tim.session.keys.current(other)?.id as string;
  // The server grants access on its own, and Ana's device writes Ana's member record
  server.cli("access", other, "Ana", "write");
  await synced(ana, tim, ana);
  expect(member(tim, other, ana)).toMatchObject({ verified: true, approved: false, hasKey: false });
  expect(wrapFor(tim, other, original, ana)).toBeUndefined();
  expect(await waiting(ana)).toEqual([other]);

  // Ana's key for Private, dated ahead, wrapped for Tim
  const theirs = await key(ana, other, tim, Date.now() + 365 * 24 * 3600 * 1000);
  await synced(ana, tim);
  expect(tim.session.keys.get(theirs, other)).toBeUndefined();
  expect(tim.session.keys.current(other)?.id).toBe(original);
  expect(member(tim, other, ana)).toMatchObject({ approved: false, offers: true });
  expect(wrapFor(tim, other, original, ana)).toBeUndefined();
  expect(await waiting(ana)).toEqual([other]);
});

test("a new device isn't joined to a ledger by a verified person's wrap alone", async () => {
  const ana = await person("Ana");
  const { tim } = await shared(ana);
  const bait = await createLedger(ana.session, "Bait");
  await synced(ana);
  server.cli("access", bait, "Tim", "write");
  await synced(tim);
  await give(ana, bait, tim);
  await synced(ana);
  const tim2 = await another(tim);
  await synced(tim2);
  expect(ledgersIn(tim2.client.replica).map((l) => l.space)).not.toContain(bait);
  expect(tim2.session.keys.current(bait)).toBeUndefined();
  const offer = waitingLedgers(tim2.session, writable(await tim2.client.meta()));
  expect(offer).toEqual([{ space: bait, offers: [fp(ana)], unverified: [] }]);
});

test.each(["recovery key", "link"])(
  "enrolling by %s removes the device's own identity from its ledgers, keeping the key",
  async (how) => {
    const tim = await person("Tim");
    const code = (await pendingRecovery(tim.session)) as string;
    const b = await new TestDevice(server, "B").open();
    const space = await createLedger(b.session, "Trip");
    const device = fp(b);
    const keys = [...b.client.replica.recordIds(space, "k")];
    const pairing = await requestCode(tim.post);
    if ("error" in pairing) throw new Error(pairing.error);
    const secret = await addEnrollment(tim.session, Date.now());
    await synced(tim);
    await b.pair("Tim", how === "link" ? pairing.code : undefined);
    await synced(b);
    const enrolled =
      how === "link"
        ? await enrollByLink(b.session, secret as Uint8Array, Date.now())
        : await enrollByRecovery(b.session, code, Date.now());
    expect(enrolled).toBe(true);
    await b.open();
    await synced(b, tim);

    expect(fp(b)).toBe(fp(tim));
    const members = membersOf(tim.session, space);
    expect(members.find((m) => m.fingerprint === device)?.removed).toBe(true);
    expect(members.find((m) => m.me)?.removed).toBe(false);
    expect([...tim.client.replica.recordIds(space, "k")]).toEqual(keys);
    expect(ledgersIn(tim.client.replica)).toEqual([{ space, name: "Trip" }]);
  }
);
