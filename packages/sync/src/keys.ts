import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { isId, randomHex } from "./cell";
import type { Write } from "./client";
import type { Key, KeyRing } from "./crypto";
import type { Replica } from "./replica";
import { utf8 } from "./text";

/** A person's X25519 keypair (docs/sync.md §8.2). */
export interface Identity {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  fingerprint: string;
}

/** An identity as a device keeps it: the private key encrypted with the device key. */
export interface StoredIdentity {
  created: number;
  publicKey: string;
  iv: Uint8Array;
  data: Uint8Array;
}

/** `seal` of §8.1. */
export interface Box {
  nonce: string;
  box: string;
}

/** A ledger key wrapped for a member, as `k_<keyId>.to_<fingerprint>` holds it. */
export interface Wrap extends Box {
  from: string;
}

const NONCE_BYTES = 12;

/** HKDF-SHA256 with an empty salt and 32 bytes of output. */
export const derive = (ikm: Uint8Array, info: string) =>
  hkdf(sha256, ikm, new Uint8Array(), utf8(info), 32);

export function sealBox(key: Uint8Array, ad: string, plaintext: Uint8Array): Box {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const box = chacha20poly1305(key, nonce, utf8(ad)).encrypt(plaintext);
  return { nonce: base64urlnopad.encode(nonce), box: base64urlnopad.encode(box) };
}

export function openBox(key: Uint8Array, ad: string, sealed: Box): Uint8Array | undefined {
  try {
    const nonce = base64urlnopad.decode(sealed.nonce);
    return chacha20poly1305(key, nonce, utf8(ad)).decrypt(base64urlnopad.decode(sealed.box));
  } catch {
    return undefined;
  }
}

export const fingerprintOf = (publicKey: Uint8Array) => bytesToHex(sha256(publicKey)).slice(0, 32);

export const encodeKey = (bytes: Uint8Array) => base64urlnopad.encode(bytes);

export function decodeKey(text: unknown): Uint8Array | undefined {
  if (typeof text !== "string") return undefined;
  try {
    const bytes = base64urlnopad.decode(text);
    return bytes.length === 32 ? bytes : undefined;
  } catch {
    return undefined;
  }
}

export function identityOf(privateKey: Uint8Array): Identity {
  const publicKey = x25519.getPublicKey(privateKey);
  return { privateKey, publicKey, fingerprint: fingerprintOf(publicKey) };
}

export const newIdentity = (): Identity => identityOf(x25519.utils.randomSecretKey());

const deviceParams = (publicKey: string, iv: Uint8Array<ArrayBuffer>): AesGcmParams => ({
  name: "AES-GCM",
  iv,
  additionalData: utf8(`peanuts/device|${publicKey}`),
});

/** Encrypts an identity's private key with the device key. */
export async function storeIdentity(
  deviceKey: CryptoKey,
  identity: Identity,
  created: number
): Promise<StoredIdentity> {
  const publicKey = encodeKey(identity.publicKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    deviceParams(publicKey, iv),
    deviceKey,
    new Uint8Array(identity.privateKey)
  );
  return { created, publicKey, iv, data: new Uint8Array(data) };
}

/** The identity a device keeps; undefined if it doesn't decrypt. */
export async function unlockIdentity(
  deviceKey: CryptoKey,
  stored: StoredIdentity
): Promise<Identity | undefined> {
  try {
    const plain = await crypto.subtle.decrypt(
      deviceParams(stored.publicKey, new Uint8Array(stored.iv)),
      deviceKey,
      new Uint8Array(stored.data)
    );
    const identity = identityOf(new Uint8Array(plain));
    return encodeKey(identity.publicKey) === stored.publicKey ? identity : undefined;
  } catch {
    return undefined;
  }
}

const wrapAd = (space: string, keyId: string, from: string, to: string) =>
  `peanuts/wrap|${space}|${keyId}|${from}|${to}`;

/** Wraps a ledger key for a member (§8.3). */
export function wrapKey(
  space: string,
  key: Key,
  me: Identity,
  to: { fingerprint: string; publicKey: Uint8Array }
): Wrap {
  const ad = wrapAd(space, key.id, me.fingerprint, to.fingerprint);
  const wrapping = derive(x25519.getSharedSecret(me.privateKey, to.publicKey), ad);
  return { from: me.fingerprint, ...sealBox(wrapping, ad, key.bytes) };
}

/** A ledger key wrapped for `me` by the person with public key `from`. */
export function unwrapKey(
  space: string,
  keyId: string,
  wrap: Wrap,
  me: Identity,
  from: Uint8Array
): Uint8Array | undefined {
  const ad = wrapAd(space, keyId, wrap.from, me.fingerprint);
  try {
    const wrapping = derive(x25519.getSharedSecret(me.privateKey, from), ad);
    const key = openBox(wrapping, ad, wrap);
    return key?.length === 32 ? key : undefined;
  } catch {
    return undefined;
  }
}

/** A new ledger key, wrapped for its creator, with the creator's member record. */
export function newLedgerKey(
  space: string,
  me: Identity,
  created: number
): { key: Key; writes: Write[] } {
  const key: Key = { id: randomHex(16), bytes: crypto.getRandomValues(new Uint8Array(32)) };
  const k = `k_${key.id}`;
  const u = `u_${me.fingerprint}`;
  return {
    key,
    writes: [
      { space, record: k, field: `to_${me.fingerprint}`, value: wrapKey(space, key, me, me) },
      { space, record: k, field: "created", value: created },
      { space, record: u, field: "publicKey", value: encodeKey(me.publicKey) },
      { space, record: u, field: "created", value: created },
    ],
  };
}

const isWrap = (v: unknown): v is Wrap =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Wrap).from === "string" &&
  typeof (v as Wrap).nonce === "string" &&
  typeof (v as Wrap).box === "string";

/**
 * Ledger keys from the `k_` records in a replica, unwrapped with an identity. A wrap counts if
 * it's from the identity itself or from a person `trusts` accepts.
 */
export class LedgerKeys implements KeyRing {
  private replica: Replica | undefined;
  private byId = new Map<string, { space: string; created: number; bytes: Uint8Array }>();
  private currentBySpace = new Map<string, Key | null>();

  constructor(
    private me: Identity,
    private trusts: (fingerprint: string) => boolean = () => false
  ) {}

  /** Reads keys from this replica from now on. */
  watch(replica: Replica) {
    this.replica = replica;
    replica.subscribe((change) => {
      for (const s of change.dropped) this.currentBySpace.delete(s);
      for (const c of change.cells)
        if (c.record.startsWith("k_")) this.currentBySpace.delete(c.space);
    });
  }

  /** A key made on this device, before its records reach the replica. */
  add(space: string, key: Key, created: number) {
    this.byId.set(key.id, { space, created, bytes: key.bytes });
    this.currentBySpace.delete(space);
  }

  get(id: string) {
    const held = this.byId.get(id);
    if (held) return held.bytes;
    for (const space of this.replica?.spaceIds() ?? []) {
      const bytes = this.unwrap(space, id);
      if (bytes) return bytes;
    }
    return undefined;
  }

  /** Every key held for a space. */
  held(space: string): Key[] {
    const ids = new Set<string>();
    for (const record of this.replica?.recordIds(space, "k") ?? []) ids.add(record.slice(2));
    for (const [id, key] of this.byId) if (key.space === space) ids.add(id);
    return [...ids].flatMap((id) => {
      const bytes = this.get(id);
      return bytes ? [{ id, bytes }] : [];
    });
  }

  current(space: string) {
    const cached = this.currentBySpace.get(space);
    if (cached !== undefined) return cached ?? undefined;
    let best: { key: Key; created: number } | undefined;
    const consider = (id: string, created: number, bytes: Uint8Array | undefined) => {
      if (!bytes) return;
      if (!best || created > best.created || (created === best.created && id > best.key.id))
        best = { key: { id, bytes }, created };
    };
    for (const [id, held] of this.byId)
      if (held.space === space) consider(id, held.created, held.bytes);
    for (const record of this.replica?.recordIds(space, "k") ?? []) {
      const id = record.slice(2);
      const created = this.replica?.value({ space, record, field: "created" });
      if (typeof created === "number") consider(id, created, this.get(id));
    }
    this.currentBySpace.set(space, best?.key ?? null);
    return best?.key;
  }

  private unwrap(space: string, id: string): Uint8Array | undefined {
    const replica = this.replica;
    if (!replica || !isId("k", `k_${id}`)) return undefined;
    const record = `k_${id}`;
    const wrap = replica.value({ space, record, field: `to_${this.me.fingerprint}` });
    if (!isWrap(wrap)) return undefined;
    const from = this.publicKeyOf(space, wrap.from);
    if (!from) return undefined;
    const bytes = unwrapKey(space, id, wrap, this.me, from);
    const created = replica.value({ space, record, field: "created" });
    if (bytes)
      this.byId.set(id, { space, created: typeof created === "number" ? created : 0, bytes });
    return bytes;
  }

  private publicKeyOf(space: string, fingerprint: string): Uint8Array | undefined {
    if (fingerprint === this.me.fingerprint) return this.me.publicKey;
    if (!this.trusts(fingerprint)) return undefined;
    const key = decodeKey(
      this.replica?.value({ space, record: `u_${fingerprint}`, field: "publicKey" })
    );
    return key && fingerprintOf(key) === fingerprint ? key : undefined;
  }
}
