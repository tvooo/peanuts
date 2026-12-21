import { newId, newRecoveryCode, requestCode } from "@peanuts/sync";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  addEnrollment,
  canSync,
  confirmRecovery,
  enrollByLink,
  enrollByRecovery,
  identityStatus,
  pendingRecovery,
  personalSpace,
} from "@/models/identity";
import { createLedger, ledgersIn } from "@/models/session";
import { Server, TestDevice } from "./server";

let server: Server;

beforeEach(async () => {
  server = new Server();
  server.person("Tim");
  await server.start();
});

afterEach(() => server.stop());

const name = (d: TestDevice, space: string, record: string) =>
  d.client.replica.value({ space, record, field: "name" });
const setName = (d: TestDevice, space: string, record: string, value: string) =>
  d.client.set([{ space, record, field: "name", value }]);
const outbox = (d: TestDevice) => d.storage.transaction((tx) => tx.outbox());

/** The first device: a ledger, paired, with the person's identity */
async function first() {
  const a = await new TestDevice(server, "A").open();
  const space = await createLedger(a.session, "Home");
  await a.pair("Tim");
  expect(await a.sync()).toEqual({ ok: true });
  const personal = personalSpace(await a.client.meta()) as string;
  return { a, space, personal, code: (await pendingRecovery(a.session)) as string };
}

/** Another device, enrolled by recovery key */
async function enrolled(deviceName: string, code: string) {
  const d = await new TestDevice(server, deviceName).open();
  await d.pair("Tim");
  expect(await d.sync()).toEqual({ ok: true });
  expect(await enrollByRecovery(d.session, code, Date.now())).toBe(true);
  await d.open();
  expect(await d.sync()).toEqual({ ok: true });
  return d;
}

test("the first device writes the identity, and shows its recovery key until stored", async () => {
  const { a, code } = await first();
  expect(identityStatus(a.session, await a.client.meta())).toBe("mine");
  expect(code).toMatch(/^[0-9A-Z]{30}$/);
  await confirmRecovery(a.storage);
  expect(await pendingRecovery(a.session)).toBeUndefined();
  expect(await outbox(a)).toEqual([]);
});

test("a device enrolled by recovery key reads the ledgers, and edits go both ways", async () => {
  const { a, space, code } = await first();
  const b = await new TestDevice(server, "B").open();
  await b.pair("Tim");
  expect(await b.sync()).toEqual({ ok: true });
  expect(identityStatus(b.session, await b.client.meta())).toBe("other");
  expect(ledgersIn(b.client.replica)).toEqual([]);
  expect(await enrollByRecovery(b.session, newRecoveryCode(), Date.now())).toBe(false);
  expect(await enrollByRecovery(b.session, code, Date.now())).toBe(true);
  await b.open();
  expect(ledgersIn(b.client.replica)).toEqual([{ space, name: "Home" }]);
  expect(identityStatus(b.session, await b.client.meta())).toBe("mine");
  expect(await pendingRecovery(b.session)).toBeUndefined();

  const account = newId("a");
  await setName(a, space, account, "Checking");
  await a.sync();
  await b.sync();
  expect(name(b, space, account)).toBe("Checking");
  await setName(b, space, account, "Savings");
  await b.sync();
  await a.sync();
  expect(name(a, space, account)).toBe("Savings");
});

test("a device enrolled by link takes the identity, and the link stops working", async () => {
  const { a, space, personal } = await first();
  const pairing = await requestCode(a.post);
  if ("error" in pairing) throw new Error(pairing.error);
  const secret = (await addEnrollment(a.session, Date.now())) as Uint8Array;
  expect(await a.sync()).toEqual({ ok: true });

  const c = await new TestDevice(server, "C").open();
  await c.pair("Tim", pairing.code);
  expect(await c.sync()).toEqual({ ok: true });
  expect(await enrollByLink(c.session, secret, Date.now())).toBe(true);
  await c.open();
  expect(await c.sync()).toEqual({ ok: true });
  expect(ledgersIn(c.client.replica)).toEqual([{ space, name: "Home" }]);

  await a.sync();
  const [record] = a.client.replica.recordIds(personal, "e");
  expect(a.client.replica.value({ space: personal, record, field: "identity" })).toBeNull();
  expect(await enrollByLink(c.session, secret, Date.now())).toBe(false);
});

test("an expired enrollment is nulled by a device with the identity", async () => {
  const { a, personal } = await first();
  await addEnrollment(a.session, Date.now() - 11 * 60 * 1000);
  expect(await a.sync()).toEqual({ ok: true });
  const [record] = a.client.replica.recordIds(personal, "e");
  expect(a.client.replica.value({ space: personal, record, field: "identity" })).toBeNull();
  expect(await outbox(a)).toEqual([]);
});

test("ledgers made before enrolling are wrapped for the person's identity", async () => {
  const { a, code } = await first();
  const b = await new TestDevice(server, "B").open();
  const before = await createLedger(b.session, "Before pairing");
  await b.pair("Tim");
  expect(await b.sync()).toEqual({ ok: true });
  const after = await createLedger(b.session, "Before enrolling");
  expect(await b.sync()).toEqual({ ok: true });
  expect(await enrollByRecovery(b.session, code, Date.now())).toBe(true);
  await b.open();
  expect(await b.sync()).toEqual({ ok: true });
  expect(await a.sync()).toEqual({ ok: true });
  for (const d of [a, b])
    expect(ledgersIn(d.client.replica)).toEqual(
      expect.arrayContaining([
        { space: before, name: "Before pairing" },
        { space: after, name: "Before enrolling" },
      ])
    );
});

test("cells written with a clock far ahead are re-stamped, and later edits still win", async () => {
  const { a, space, code } = await first();
  const b = await enrolled("B", code);
  const account = newId("a");
  b.skew = 10 * 60 * 1000;
  await setName(b, space, account, "Ahead");
  expect(await b.sync()).toEqual({ ok: true });
  expect(b.rejections).toContain("clock_ahead");
  await a.sync();
  expect(name(a, space, account)).toBe("Ahead");
  await setName(a, space, account, "Later");
  await a.sync();
  await b.sync();
  expect(name(b, space, account)).toBe("Later");
});

test("after a restore, devices push what the backup lacks", async () => {
  const { a, space, code } = await first();
  const b = await enrolled("B", code);
  const [early, late] = [newId("a"), newId("a")];
  await setName(a, space, early, "Before the backup");
  await a.sync();
  const file = server.backup();
  const later = await createLedger(a.session, "Made after the backup");
  await a.sync();
  await setName(b, space, late, "After the backup");
  await b.sync();
  await a.sync();

  await server.stop();
  server.cli("restore", file);
  await server.start();
  expect(await a.sync()).toEqual({ ok: true });
  expect(await b.sync()).toEqual({ ok: true });
  expect(a.rejections).toContain("database_changed");
  expect(b.rejections).toContain("database_changed");

  const c = await enrolled("C", code);
  expect(ledgersIn(c.client.replica)).toEqual(
    expect.arrayContaining([
      { space, name: "Home" },
      { space: later, name: "Made after the backup" },
    ])
  );
  expect(name(c, space, early)).toBe("Before the backup");
  expect(name(c, space, late)).toBe("After the backup");
});

test("a ledger to which access is lost is deleted", async () => {
  const { a, space } = await first();
  server.cli("access", space, "Tim", "none");
  expect(await a.sync()).toEqual({ ok: true });
  expect(ledgersIn(a.client.replica)).toEqual([]);
  expect(a.client.replica.spaceIds()).not.toContain(space);
});

test("after a restore, losing access is asked about, and a kept ledger waits for access", async () => {
  const { a, space, code } = await first();
  server.cli("access", space, "Tim", "none");
  const file = server.backup();
  server.cli("access", space, "Tim", "write");
  const account = newId("a");
  await setName(a, space, account, "Kept");

  await server.stop();
  server.cli("restore", file);
  await server.start();
  expect(await a.sync()).toEqual({ ok: true });
  expect(a.asked).toEqual([space]);
  expect(ledgersIn(a.client.replica)).toEqual([{ space, name: "Home" }]);
  expect((await outbox(a)).some((e) => e.space === space)).toBe(true);

  server.cli("access", space, "Tim", "write");
  expect(await a.sync()).toEqual({ ok: true });
  expect(await outbox(a)).toEqual([]);
  const b = await enrolled("B", code);
  expect(name(b, space, account)).toBe("Kept");
});

test("a revoked device asks to pair again, and keeps its data", async () => {
  const { a, space } = await first();
  server.cli("revoke", "1");
  const account = newId("a");
  await setName(a, space, account, "Offline edit");
  expect(await a.sync()).toEqual({ ok: false, error: "unauthorized", retry: false });
  await a.pair("Tim");
  expect(await a.sync()).toEqual({ ok: true });
  expect(await outbox(a)).toEqual([]);
});

test("a device paired with another person's code doesn't sync their data", async () => {
  server.person("Ana");
  const { a } = await first();
  const paired = await a.pair("Ana");
  expect([paired.person.name, paired.owner.name]).toEqual(["Ana", "Tim"]);
  expect(canSync(await a.client.meta())).toBe(false);
});
