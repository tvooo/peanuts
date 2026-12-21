import { expect, test } from "vitest";
import {
  enrollLink,
  expiredEnrollments,
  formatRecoveryCode,
  identityWrites,
  newDeviceKey,
  newEnrollment,
  newIdentity,
  newRecoveryCode,
  normalizeRecoveryCode,
  openEnrollment,
  openForDevice,
  parseEnrollLink,
  parseVerifyLink,
  Replica,
  recoverIdentity,
  sealForDevice,
  verifyLink,
  type Write,
} from "../src/index";

const space = `s_${"1".repeat(32)}`;

const replicaOf = (writes: Write[]) => {
  const replica = new Replica();
  for (const { space, record, field, value } of writes) {
    const hlc = "1796169600000-0000-aaaaaaaaaaaaaaaa";
    replica.put({ space, record, field }, { hlc, value });
  }
  return replica;
};

test("recovery keys are 30 characters, typed in any case, with I, L and O read as digits", () => {
  const code = newRecoveryCode();
  expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{30}$/);
  const shown = formatRecoveryCode(code);
  expect(shown.split("-")).toHaveLength(6);
  expect(normalizeRecoveryCode(` ${shown.toLowerCase()} `)).toBe(code);
  expect(normalizeRecoveryCode("ilo".padEnd(30, "0"))).toBe("110".padEnd(30, "0"));
  expect(normalizeRecoveryCode("U".repeat(30))).toBeUndefined();
  expect(normalizeRecoveryCode("0".repeat(29))).toBeUndefined();
});

test("the identity opens with its recovery key only", () => {
  const me = newIdentity();
  const code = newRecoveryCode();
  const replica = replicaOf(identityWrites(space, me, code, 1));
  expect(recoverIdentity(replica, space, code)?.fingerprint).toBe(me.fingerprint);
  expect(recoverIdentity(replica, space, newRecoveryCode())).toBeUndefined();
  // Bound to the space
  const other = `s_${"2".repeat(32)}`;
  const moved = replicaOf(identityWrites(space, me, code, 1).map((w) => ({ ...w, space: other })));
  expect(recoverIdentity(moved, other, code)).toBeUndefined();
});

test("an enrollment hands over the identity until it's nulled", () => {
  const me = newIdentity();
  const created = 1796169600000;
  const { secret, writes } = newEnrollment(space, me, created);
  const replica = replicaOf([...identityWrites(space, me, newRecoveryCode(), 1), ...writes]);
  expect(openEnrollment(replica, space, secret)?.identity.fingerprint).toBe(me.fingerprint);
  expect(openEnrollment(replica, space, crypto.getRandomValues(new Uint8Array(32)))).toBe(
    undefined
  );
  expect(expiredEnrollments(replica, space, created + 599999)).toEqual([]);
  const expired = expiredEnrollments(replica, space, created + 600000);
  expect(expired).toEqual([{ space, record: writes[0]?.record, field: "identity", value: null }]);
  const nulled = replicaOf([...identityWrites(space, me, newRecoveryCode(), 1), ...writes]);
  const hlc = "1796169700000-0000-aaaaaaaaaaaaaaaa";
  nulled.put(
    { space, record: writes[0]?.record as string, field: "identity" },
    { hlc, value: null }
  );
  expect(openEnrollment(nulled, space, secret)).toBeUndefined();
});

test("an enrollment of another identity is refused", () => {
  const { secret, writes } = newEnrollment(space, newIdentity(), 1);
  const replica = replicaOf([
    ...identityWrites(space, newIdentity(), newRecoveryCode(), 1),
    ...writes,
  ]);
  expect(openEnrollment(replica, space, secret)).toBeUndefined();
});

test("enrollment links carry the code and secret in the fragment", () => {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const link = enrollLink("https://peanuts.example/", "ABCD-EFGH", secret);
  const url = new URL(link);
  expect(url.pathname).toBe("/");
  expect(parseEnrollLink(url.hash)).toEqual({ code: "ABCD-EFGH", secret });
  expect(parseEnrollLink("#/budget")).toBeUndefined();
  expect(parseEnrollLink("#enroll=ABCD-EFGH.short")).toBeUndefined();
});

test("verify links carry the public key in the fragment", () => {
  const { publicKey } = newIdentity();
  const url = new URL(verifyLink("https://peanuts.example/", publicKey));
  expect(parseVerifyLink(url.hash)).toEqual(publicKey);
  expect(parseVerifyLink("#verify=short")).toBeUndefined();
  expect(parseVerifyLink(url.hash.replace("verify", "enroll"))).toBeUndefined();
});

test("text sealed for the device opens with its key and associated data", async () => {
  const key = await newDeviceKey();
  const sealed = await sealForDevice(key, "peanuts/recovery|x", "secret");
  expect(await openForDevice(key, "peanuts/recovery|x", sealed)).toBe("secret");
  expect(await openForDevice(key, "peanuts/recovery|y", sealed)).toBeUndefined();
  expect(await openForDevice(await newDeviceKey(), "peanuts/recovery|x", sealed)).toBeUndefined();
});
