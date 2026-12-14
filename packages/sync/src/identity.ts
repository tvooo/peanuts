import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import type { Write } from "./client";
import {
  type Box,
  decodeKey,
  derive,
  encodeKey,
  type Identity,
  identityOf,
  openBox,
  sealBox,
} from "./keys";
import type { Replica } from "./replica";
import { utf8 } from "./text";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ENROLL_MS = 10 * 60 * 1000;

/** 150 random bits as 30 Crockford base-32 characters (docs/sync.md §8.2). */
export const newRecoveryCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(30)), (b) => ALPHABET[b & 31]).join("");

/** In 6 groups of 5. */
export const formatRecoveryCode = (code: string) => code.match(/.{1,5}/g)?.join("-") ?? code;

/** The characters of a typed recovery key; undefined if it can't be one. */
export function normalizeRecoveryCode(input: string): string | undefined {
  const code = input.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  return code.length === 30 && [...code].every((c) => ALPHABET.includes(c)) ? code : undefined;
}

const recoveryKey = (code: string) => derive(utf8(code), "peanuts/recovery");
const identityAd = (space: string, publicKey: string) => `peanuts/identity|${space}|${publicKey}`;

const isBox = (v: unknown): v is Box =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Box).nonce === "string" &&
  typeof (v as Box).box === "string";

/** The `identity` record of a personal space, with the private key sealed by a recovery key. */
export function identityWrites(
  space: string,
  me: Identity,
  code: string,
  created: number
): Write[] {
  const publicKey = encodeKey(me.publicKey);
  const sealed = sealBox(recoveryKey(code), identityAd(space, publicKey), me.privateKey);
  return [
    { space, record: "identity", field: "created", value: created },
    { space, record: "identity", field: "publicKey", value: publicKey },
    { space, record: "identity", field: "recovery", value: sealed },
  ];
}

/** The public key in a personal space's `identity` record. */
export function identityPublicKey(replica: Replica, space: string): string | undefined {
  const key = replica.value({ space, record: "identity", field: "publicKey" });
  return typeof key === "string" ? key : undefined;
}

/** The identity of a personal space, unlocked with its recovery key. */
export function recoverIdentity(
  replica: Replica,
  space: string,
  code: string
): Identity | undefined {
  const publicKey = identityPublicKey(replica, space);
  const sealed = replica.value({ space, record: "identity", field: "recovery" });
  if (!publicKey || !isBox(sealed)) return undefined;
  const privateKey = openBox(recoveryKey(code), identityAd(space, publicKey), sealed);
  return checked(privateKey, publicKey);
}

const checked = (privateKey: Uint8Array | undefined, publicKey: string) => {
  if (privateKey?.length !== 32) return undefined;
  const identity = identityOf(privateKey);
  return encodeKey(identity.publicKey) === publicKey ? identity : undefined;
};

const enrollKey = (secret: Uint8Array) => derive(secret, "peanuts/enroll");
const enrollAd = (space: string, record: string) => `peanuts/enroll|${space}|${record}`;
const enrollRecord = (secret: Uint8Array) => `e_${bytesToHex(sha256(secret)).slice(0, 32)}`;

/** An `e_` record that hands the identity to a new device (docs/sync.md §8.5). */
export function newEnrollment(space: string, me: Identity, created: number) {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const record = enrollRecord(secret);
  const sealed = sealBox(enrollKey(secret), enrollAd(space, record), me.privateKey);
  const writes: Write[] = [
    { space, record, field: "created", value: created },
    { space, record, field: "identity", value: sealed },
    { space, record, field: "expires", value: created + ENROLL_MS },
  ];
  return { secret, record, writes };
}

/** The identity an enrollment holds, if it's the personal space's. */
export function openEnrollment(replica: Replica, space: string, secret: Uint8Array) {
  const record = enrollRecord(secret);
  const sealed = replica.value({ space, record, field: "identity" });
  const publicKey = identityPublicKey(replica, space);
  if (!publicKey || !isBox(sealed)) return undefined;
  const identity = checked(openBox(enrollKey(secret), enrollAd(space, record), sealed), publicKey);
  return identity && { identity, record };
}

/** Nulls the identity of enrollments past `expires`. */
export function expiredEnrollments(replica: Replica, space: string, now: number): Write[] {
  return [...replica.recordIds(space, "e")].flatMap((record) => {
    const expires = replica.value({ space, record, field: "expires" });
    const sealed = replica.value({ space, record, field: "identity" });
    return isBox(sealed) && typeof expires === "number" && expires <= now
      ? [{ space, record, field: "identity", value: null }]
      : [];
  });
}

/** The link a new device opens, to `page`; the fragment never reaches the server. */
export const enrollLink = (page: string, code: string, secret: Uint8Array) =>
  `${page}#enroll=${code}.${base64urlnopad.encode(secret)}`;

/** The code and secret of an enrollment link's fragment. */
export function parseEnrollLink(hash: string): { code: string; secret: Uint8Array } | undefined {
  const [, code, secret] = /^#enroll=([0-9A-Za-z-]+)\.([0-9A-Za-z_-]{43})$/.exec(hash) ?? [];
  if (!code || !secret) return undefined;
  try {
    return { code, secret: base64urlnopad.decode(secret) };
  } catch {
    return undefined;
  }
}

/**
 * The link in a person's fingerprint QR code: another device that opens it offers to verify them
 * (docs/sync.md §8.4).
 */
export const verifyLink = (page: string, publicKey: Uint8Array) =>
  `${page}#verify=${encodeKey(publicKey)}`;

/** The public key of a verify link's fragment. */
export function parseVerifyLink(hash: string): Uint8Array | undefined {
  const [, key] = /^#verify=([0-9A-Za-z_-]{43})$/.exec(hash) ?? [];
  return key ? decodeKey(key) : undefined;
}

const deviceParams = (ad: string, iv: Uint8Array<ArrayBuffer>): AesGcmParams => ({
  name: "AES-GCM",
  iv,
  additionalData: utf8(ad),
});

/** Text encrypted with the device key, such as a recovery key until the user stored it. */
export interface DeviceSealed {
  iv: Uint8Array;
  data: Uint8Array;
}

export async function sealForDevice(deviceKey: CryptoKey, ad: string, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(deviceParams(ad, iv), deviceKey, utf8(text));
  return { iv, data: new Uint8Array(data) };
}

export async function openForDevice(deviceKey: CryptoKey, ad: string, sealed: DeviceSealed) {
  try {
    const plain = await crypto.subtle.decrypt(
      deviceParams(ad, new Uint8Array(sealed.iv)),
      deviceKey,
      new Uint8Array(sealed.data)
    );
    return new TextDecoder().decode(plain);
  } catch {
    return undefined;
  }
}
