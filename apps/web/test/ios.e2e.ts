import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Cell, enrollLink, requestCode } from "@peanuts/sync";
import { afterEach, beforeEach, expect, test } from "vitest";
import { INFLOW_ID } from "@/models/Budget";
import { addEnrollment, pendingRecovery } from "@/models/identity";
import { Ledger } from "@/models/Ledger";
import { ledgerFileRecords } from "@/models/ledgerFile";
import { approve, verifyPerson } from "@/models/members";
import { createLedger } from "@/models/session";
import { Server, TestDevice } from "./server";

const pkg = new URL("../../ios/PeanutsCore", import.meta.url).pathname;
/** The Swift tests, filtered to `RealServer`; PEANUTS_SWIFT_TEST replaces `swift test` */
const swift = process.env.PEANUTS_SWIFT_TEST?.split(" ") ?? [
  "swift",
  "test",
  "--package-path",
  pkg,
];

let server: Server;

beforeEach(async () => {
  server = new Server();
  server.person("Tim");
  server.person("Ana");
  await server.start();
});

afterEach(() => server.stop());

const synced = async (...devices: TestDevice[]) => {
  for (const d of devices) expect(await d.sync()).toEqual({ ok: true });
};

async function person(who: string) {
  const d = await new TestDevice(server, who).open();
  await d.pair(who);
  await synced(d);
  return d;
}

const fp = (d: TestDevice) => d.session.me.fingerprint;
/** What the phone must show of a ledger today */
const figures = (ledger: Ledger, id: string) => ({
  id,
  ready: ledger.availableToBudget(new Date()),
  balances: ledger.accounts.map((a) => [
    a.id,
    ledger.getAccountBalance(a),
    ledger.getClearedAccountBalance(a),
  ]),
});
const verify = (d: TestDevice, other: TestDevice) =>
  verifyPerson(d.session, other.session.me.publicKey, other.name, Date.now());
const cells = (d: TestDevice) =>
  d.storage.transaction(
    async (tx) =>
      new Map((await tx.all()).map((c: Cell) => [`${c.space}/${c.record}/${c.field}`, c]))
  );

test("the iOS core pairs, enrolls, syncs and decrypts", async () => {
  const tim = await person("Tim");
  const ana = await person("Ana");
  const starter = readFileSync(new URL("../../../samples/starter.json", import.meta.url), "utf8");
  const records = ledgerFileRecords(JSON.parse(starter), Date.now());
  records.set("ledger", { ...records.get("ledger"), name: "Home" });
  const home = await createLedger(tim.session, "Home", records);
  // Ana's ledgers: Tim accepts "Trip" and not "Party"
  const trip = await createLedger(ana.session, "Trip");
  const party = await createLedger(ana.session, "Party");
  await synced(tim, ana);
  server.cli("access", trip, "Tim", "write");
  server.cli("access", party, "Tim", "write");
  await verify(tim, ana);
  await verify(ana, tim);
  await synced(tim, ana);
  await approve(ana.session, trip, fp(tim), Date.now());
  await approve(ana.session, party, fp(tim), Date.now());
  await synced(ana, tim);
  await approve(tim.session, trip, fp(ana), Date.now());
  await synced(tim);

  const pairing = await requestCode(tim.post);
  if ("error" in pairing) throw new Error(pairing.error);
  const secret = (await addEnrollment(tim.session, Date.now())) as Uint8Array;
  await synced(tim);
  const before = await cells(tim);

  const input = join(server.dir, "ios.json");
  writeFileSync(
    input,
    JSON.stringify({
      server: server.url,
      link: enrollLink(`${server.url}/`, pairing.code, secret),
      code: server.cli("codes", "Tim"),
      anaCode: server.cli("codes", "Ana"),
      recovery: await pendingRecovery(tim.session),
      fingerprint: fp(tim),
      anaFingerprint: fp(ana),
      ledgers: ["Home", "Trip", null],
      waiting: party,
      home: figures(new Ledger(tim.session.client, home, { me: fp(tim) }), home),
    })
  );
  const run = spawnSync(swift[0], [...swift.slice(1), "--filter", "RealServer"], {
    env: { ...process.env, PEANUTS_E2E: input },
    encoding: "utf8",
    timeout: 600_000,
  });
  const out = `${run.stdout}${run.stderr}`;
  expect(run.status, out).toBe(0);
  expect(out).toMatch(/RealServer passed/);

  // The phone used the enrollment, and added, edited, moved, deleted and restored in "Home" as the web would
  await synced(tim);
  const after = await cells(tim);
  const changed = [...after]
    .filter(([k, c]) => before.get(k)?.hlc !== c.hlc)
    .map(([k, c]) => [k, c.value]);
  const record = [...before.keys()].find((k) => /\/e_\w+\/identity$/.test(k));
  expect(changed.filter(([k]) => !k.startsWith(`${home}/`))).toEqual([[record, "null"]]);
  const ledger = new Ledger(tim.session.client, home, { me: fp(tim) });
  const added = ledger.transactions.find((t) => t.postings[0]?.note === "e2e");
  const envelope = added?.postings[0]?.budget;
  expect(added && [added.payee?.name, added.amount, added.status, added.isSplit]).toEqual([
    "Bäckerei",
    -2345,
    "open",
    false,
  ]);
  expect(envelope).toBeTruthy();
  const moved = ledger.moves.find((m) => m.note === "e2e");
  expect(moved && [moved.from?.id, moved.to, moved.amount, moved.by]).toEqual([
    INFLOW_ID,
    envelope,
    500,
    fp(tim),
  ]);
  // Every cell the phone wrote to "Home" belongs to one of the three records
  const written = new Set([added?.id, added?.payee?.id, moved?.id]);
  for (const [k] of changed.filter(([k]) => k.startsWith(`${home}/`)))
    expect(written).toContain(k.split("/")[1]);
}, 900_000);
