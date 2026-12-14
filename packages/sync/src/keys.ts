import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { derivedId, isId, randomHex } from "./cell";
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

/** A ledger key with what its wraps bind (§8.3) */
export interface SpaceKey extends Key {
  created: number;
  /** Fingerprints of removed members, who never get this key or a later one */
  excludes: string[];
}

type Bound = Omit<SpaceKey, "bytes">;

const wrapAd = (space: string, key: Bound, from: string, to: string) =>
  `peanuts/wrap|${space}|${key.id}|${key.created}|${key.excludes.join(",")}|${from}|${to}`;

/** Wraps a ledger key for a member (§8.3). */
export function wrapKey(
  space: string,
  key: SpaceKey,
  me: Identity,
  to: { fingerprint: string; publicKey: Uint8Array }
): Wrap {
  const ad = wrapAd(space, key, me.fingerprint, to.fingerprint);
  const wrapping = derive(x25519.getSharedSecret(me.privateKey, to.publicKey), ad);
  return { from: me.fingerprint, ...sealBox(wrapping, ad, key.bytes) };
}

/** A ledger key wrapped for `me` by the person with public key `from`. */
export function unwrapKey(
  space: string,
  key: Bound,
  wrap: Wrap,
  me: Identity,
  from: Uint8Array
): Uint8Array | undefined {
  const ad = wrapAd(space, key, wrap.from, me.fingerprint);
  try {
    const wrapping = derive(x25519.getSharedSecret(me.privateKey, from), ad);
    const bytes = openBox(wrapping, ad, wrap);
    return bytes?.length === 32 ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** What a `k_` record says its wraps bind; undefined if malformed */
function boundOf(replica: Replica, space: string, id: string): Bound | undefined {
  const record = `k_${id}`;
  const created = replica.value({ space, record, field: "created" });
  const excludes = replica.value({ space, record, field: "excludes" }) ?? [];
  if (typeof created !== "number" || !Number.isFinite(created)) return undefined;
  if (!Array.isArray(excludes) || !excludes.every((f) => typeof f === "string")) return undefined;
  return { id, created, excludes };
}

/** A new key for a space, wrapped for its creator, excluding removed members. */
export function newSpaceKey(
  space: string,
  me: Identity,
  created: number,
  excludes: string[] = []
): { key: SpaceKey; writes: Write[] } {
  const key: SpaceKey = {
    id: randomHex(16),
    bytes: crypto.getRandomValues(new Uint8Array(32)),
    created,
    excludes: [...new Set(excludes)].sort(),
  };
  const k = `k_${key.id}`;
  const writes: Write[] = [
    { space, record: k, field: `to_${me.fingerprint}`, value: wrapKey(space, key, me, me) },
    { space, record: k, field: "created", value: created },
  ];
  if (key.excludes.length)
    writes.push({ space, record: k, field: "excludes", value: key.excludes });
  return { key, writes };
}

/** A new ledger's first key, wrapped for its creator, with the creator's member record. */
export function newLedgerKey(
  space: string,
  me: Identity,
  created: number
): { key: SpaceKey; writes: Write[] } {
  const { key, writes } = newSpaceKey(space, me, created);
  const u = `u_${me.fingerprint}`;
  return {
    key,
    writes: [
      ...writes,
      { space, record: u, field: "publicKey", value: encodeKey(me.publicKey) },
      { space, record: u, field: "created", value: created },
    ],
  };
}

/** The key of a person's own space (docs/sync.md §8.2). */
export const personalKey = (me: Identity): Key => ({
  id: bytesToHex(sha256(utf8(`personal|${me.fingerprint}`))).slice(0, 32),
  bytes: derive(me.privateKey, "peanuts/personal"),
});

/**
 * The record in a person's own space approving a member of a ledger: their devices exchange the
 * ledger's keys with that member (docs/sync.md §8.4).
 */
export const approvalRecord = (space: string, fingerprint: string) =>
  derivedId("w", `approve|${space}|${fingerprint}`);

/** In 8 groups of 4 digits. */
export const formatFingerprint = (fingerprint: string) =>
  fingerprint.match(/.{1,4}/g)?.join(" ") ?? fingerprint;

const isWrap = (v: unknown): v is Wrap =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Wrap).from === "string" &&
  typeof (v as Wrap).nonce === "string" &&
  typeof (v as Wrap).box === "string";

interface Held extends SpaceKey {
  /** Who wrapped it for this identity */
  from: string;
}

/**
 * The keys an identity holds (docs/sync.md §8): the personal key, for the personal space only,
 * and in other spaces the keys of their `k_` records wrapped for it by itself or by a verified
 * member its person approved for that space, with the `created` and `excludes` the wrap binds.
 * A key becomes current only if it's from itself or from such a member who isn't removed.
 */
export class LedgerKeys implements KeyRing {
  private replica: Replica | undefined;
  private personal: string | undefined;
  private readonly own: Key;
  /** By space, then key ID */
  private held = new Map<string, Map<string, Held>>();
  private currentBySpace = new Map<string, Key | null>();

  constructor(private me: Identity) {
    this.own = personalKey(me);
  }

  /** Reads keys from this replica from now on. */
  watch(replica: Replica) {
    this.replica = replica;
    replica.subscribe((change) => {
      for (const s of change.dropped) {
        this.currentBySpace.delete(s);
        this.held.delete(s);
      }
      for (const c of change.cells) {
        if (c.record.startsWith("v_") || c.record.startsWith("w_")) this.currentBySpace.clear();
        else if (c.record.startsWith("k_") || c.record.startsWith("u_"))
          this.currentBySpace.delete(c.space);
      }
    });
  }

  get personalSpace() {
    return this.personal;
  }

  /** The person's own space, once a sync listed it. Returns whether it changed. */
  setPersonal(space: string | undefined) {
    if (space === this.personal) return false;
    this.personal = space;
    this.currentBySpace.clear();
    return true;
  }

  /** A key made on this device, before its records reach the replica. */
  add(space: string, key: SpaceKey) {
    this.inSpace(space).set(key.id, { ...key, from: this.me.fingerprint });
    this.currentBySpace.delete(space);
  }

  get(id: string, space?: string) {
    if (space === undefined) {
      if (id === this.own.id && this.personal) return this.own.bytes;
      for (const s of this.replica?.spaceIds() ?? []) {
        const bytes = s !== this.personal && this.key(s, id)?.bytes;
        if (bytes) return bytes;
      }
      return undefined;
    }
    if (space === this.personal) return id === this.own.id ? this.own.bytes : undefined;
    return this.key(space, id)?.bytes;
  }

  /** Every ledger key held for a space. */
  keysOf(space: string): SpaceKey[] {
    if (space === this.personal) return [];
    const ids = new Set(this.held.get(space)?.keys());
    for (const record of this.replica?.recordIds(space, "k") ?? []) ids.add(record.slice(2));
    return [...ids].flatMap((id) => {
      const held = this.key(space, id);
      return held
        ? [{ id, bytes: held.bytes, created: held.created, excludes: held.excludes }]
        : [];
    });
  }

  current(space: string) {
    if (space === this.personal) return this.own;
    const cached = this.currentBySpace.get(space);
    if (cached !== undefined) return cached ?? undefined;
    let best: Key | undefined;
    for (const key of this.keysOf(space)) {
      const from = this.key(space, key.id)?.from;
      if (from && this.mayLead(space, from) && (!best || this.later(space, key, best))) best = key;
    }
    this.currentBySpace.set(space, best ?? null);
    return best;
  }

  /** The keys to wrap for other members: those held, up to the current one (docs/sync.md §8.3) */
  toWrap(space: string): SpaceKey[] {
    const current = this.current(space);
    if (!current || space === this.personal) return [];
    return this.keysOf(space).filter((key) => !this.later(space, key, current));
  }

  /** Whether this identity's person approved a member of a space, by a `w_` record (§8.4) */
  approved(space: string, fingerprint: string) {
    if (fingerprint === this.me.fingerprint) return true;
    if (!this.personal) return false;
    const record = approvalRecord(space, fingerprint);
    // Readable only if written with the personal key
    return this.replica?.value({ space: this.personal, record, field: "created" }) !== undefined;
  }

  /** The greatest `created` of the keys held for a space */
  latest(space: string): number | undefined {
    const created = this.keysOf(space).map((key) => key.created);
    return created.length ? Math.max(...created) : undefined;
  }

  /** A verified person's public key, from their `v_` record in the personal space (§8.4). */
  verifiedKey(fingerprint: string): Uint8Array | undefined {
    if (!this.personal) return undefined;
    const record = `v_${fingerprint}`;
    const key = decodeKey(
      this.replica?.value({ space: this.personal, record, field: "publicKey" })
    );
    return key && fingerprintOf(key) === fingerprint ? key : undefined;
  }

  /** Whether a member was removed: their `u_` record says so, or a key held excludes them. */
  removed(space: string, fingerprint: string) {
    const removed = this.replica?.value({ space, record: `u_${fingerprint}`, field: "removed" });
    if (typeof removed === "number") return true;
    return this.keysOf(space).some((key) => key.excludes.includes(fingerprint));
  }

  /** Whether `a` comes after `b` in (created, key ID) */
  private later(space: string, a: Key, b: Key) {
    const [ca, cb] = [this.created(space, a.id), this.created(space, b.id)];
    return ca > cb || (ca === cb && a.id > b.id);
  }

  private created(space: string, id: string) {
    return this.key(space, id)?.created ?? 0;
  }

  private mayLead(space: string, from: string) {
    return from === this.me.fingerprint || !this.removed(space, from);
  }

  private inSpace(space: string) {
    const keys = this.held.get(space) ?? new Map<string, Held>();
    this.held.set(space, keys);
    return keys;
  }

  private key(space: string, id: string): Held | undefined {
    return this.held.get(space)?.get(id) ?? this.unwrap(space, id);
  }

  private unwrap(space: string, id: string): Held | undefined {
    const replica = this.replica;
    const record = `k_${id}`;
    if (!replica || space === this.personal || !isId("k", record)) return undefined;
    const wrap = replica.value({ space, record, field: `to_${this.me.fingerprint}` });
    const bound = boundOf(replica, space, id);
    if (!isWrap(wrap) || !bound) return undefined;
    const from =
      wrap.from === this.me.fingerprint
        ? this.me.publicKey
        : this.approved(space, wrap.from)
          ? this.verifiedKey(wrap.from)
          : undefined;
    const bytes = from && unwrapKey(space, bound, wrap, this.me, from);
    if (!bytes) return undefined;
    const held = { ...bound, bytes, from: wrap.from };
    this.inSpace(space).set(id, held);
    return held;
  }
}
