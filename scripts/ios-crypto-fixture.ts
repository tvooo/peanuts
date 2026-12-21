// Writes apps/ios/PeanutsCore/Tests/PeanutsCoreTests/crypto.json, values made by packages/sync for the Swift core to
// open (docs/sync.md §7, §8). Run: node --import tsx scripts/ios-crypto-fixture.ts
import { writeFileSync } from "node:fs";
import {
  derivedId,
  encodeKey,
  enrollLink,
  identityWrites,
  newEnrollment,
  newIdentity,
  newSpace,
  newSpaceKey,
  personalKey,
  seal,
  wrapKey,
} from "../packages/sync/src/index";

const b64 = encodeKey;
const tim = newIdentity();
const ana = newIdentity();
const personal = newSpace();
const ledger = newSpace();
const created = 1765000000000;

const own = newSpaceKey(ledger, tim, created);
const fromAna = newSpaceKey(ledger, ana, created + 1, ["0123456789abcdef0123456789abcdef"]);
const anaWrap = wrapKey(ledger, fromAna.key, ana, tim);

const hlc = "1765000000000-0000-0123456789abcdef";
const cell = (
  space: string,
  record: string,
  field: string,
  text: string,
  key: { id: string; bytes: Uint8Array }
) => ({
  space,
  record,
  field,
  hlc,
  text,
  value: seal({ space, record, field, value: text, hlc }, key),
});

const code = "0123456789ABCDEFGHJKMNPQRSTVWX";
const identity = identityWrites(personal, tim, code, created);
const enrollment = newEnrollment(personal, tim, created);

const fixture = {
  tim: {
    privateKey: b64(tim.privateKey),
    publicKey: b64(tim.publicKey),
    fingerprint: tim.fingerprint,
  },
  ana: {
    privateKey: b64(ana.privateKey),
    publicKey: b64(ana.publicKey),
    fingerprint: ana.fingerprint,
  },
  personal,
  ledger,
  personalKey: { id: personalKey(tim).id, bytes: b64(personalKey(tim).bytes) },
  keys: [
    {
      id: own.key.id,
      bytes: b64(own.key.bytes),
      created: own.key.created,
      excludes: own.key.excludes,
      writes: own.writes,
    },
    {
      id: fromAna.key.id,
      bytes: b64(fromAna.key.bytes),
      created: fromAna.key.created,
      excludes: fromAna.key.excludes,
      writes: [
        ...fromAna.writes,
        {
          space: ledger,
          record: `k_${fromAna.key.id}`,
          field: `to_${tim.fingerprint}`,
          value: anaWrap,
        },
      ],
    },
  ],
  cells: [
    cell(ledger, "ledger", "name", JSON.stringify("Home"), own.key),
    cell(ledger, derivedId("a", "x"), "name", JSON.stringify("Girokonto ✓ \u{1F95C}"), fromAna.key),
    cell(personal, `v_${ana.fingerprint}`, "name", JSON.stringify("Ana"), personalKey(tim)),
  ],
  recovery: { code, typed: "0i23-4567-89ab-cdef-ghjk-mnpq-rstv-wx", writes: identity },
  enrollment: {
    secret: b64(enrollment.secret),
    record: enrollment.record,
    writes: enrollment.writes,
  },
  link: enrollLink("https://peanuts.example.com:8443/app/", "ABCD-EFGH", enrollment.secret),
};

const out = new URL("../apps/ios/PeanutsCore/Tests/PeanutsCoreTests/crypto.json", import.meta.url);
writeFileSync(out, `${JSON.stringify(fixture, null, 2)}\n`);
