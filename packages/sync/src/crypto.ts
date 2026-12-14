import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { base64urlnopad } from "@scure/base";
import { type Cell, randomHex } from "./cell";
import { fromUtf8, utf8, utf8Length } from "./text";

/** A 256-bit key and its ID, 32 lowercase hex digits. */
export interface Key {
  id: string;
  bytes: Uint8Array;
}

export interface KeyRing {
  /** The key new values in a space are written with. */
  current(space: string): Key | undefined;
  /** A held key, by ID; with `space`, only if it's a key of that space. */
  get(id: string, space?: string): Uint8Array | undefined;
}

export const MAX_PLAINTEXT_BYTES = 49000;
const NONCE_BYTES = 12;

/** Identity, enrollment, member and key records, whose values aren't encrypted. */
export const isPlainRecord = (record: string) =>
  record === "identity" ||
  record.startsWith("e_") ||
  record.startsWith("u_") ||
  record.startsWith("k_");

const associated = (c: Omit<Cell, "value">, keyId: string) =>
  utf8(`peanuts/c1|${c.space}|${c.record}|${c.field}|${c.hlc}|${keyId}`);

/** The wire value of a cell whose `value` is plaintext. */
export function seal(c: Cell, key: Key): string {
  if (utf8Length(c.value) > MAX_PLAINTEXT_BYTES)
    throw new Error(`${c.field} is longer than ${MAX_PLAINTEXT_BYTES} bytes`);
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const box = chacha20poly1305(key.bytes, nonce, associated(c, key.id)).encrypt(utf8(c.value));
  const payload = new Uint8Array(NONCE_BYTES + box.length);
  payload.set(nonce);
  payload.set(box, NONCE_BYTES);
  return `c1.${key.id}.${base64urlnopad.encode(payload)}`;
}

/** The plaintext of a cell's wire value; undefined if it doesn't decrypt. */
export function open(c: Cell, keys: KeyRing): string | undefined {
  const keyId = keyIdOf(c.value);
  const key = keyId && keys.get(keyId, c.space);
  if (!key) return undefined;
  try {
    const payload = base64urlnopad.decode(c.value.slice(36));
    const cipher = chacha20poly1305(key, payload.subarray(0, NONCE_BYTES), associated(c, keyId));
    return fromUtf8(cipher.decrypt(payload.subarray(NONCE_BYTES)));
  } catch {
    return undefined;
  }
}

/** The key ID of a wire value, unchecked: an unknown ID finds no key. */
export const keyIdOf = (value: string): string | undefined =>
  value.startsWith("c1.") && value.charCodeAt(35) === 46 ? value.slice(3, 35) : undefined;

/** Keys held in memory. Writers use the one with the greatest (created, ID) per space. */
export class MemoryKeyRing implements KeyRing {
  private bySpace = new Map<string, Map<string, Uint8Array>>();
  private currentBySpace = new Map<string, { key: Key; created: number }>();

  add(space: string, key: Key, created = 0) {
    const keys = this.bySpace.get(space) ?? new Map<string, Uint8Array>();
    this.bySpace.set(space, keys.set(key.id, key.bytes));
    const now = this.currentBySpace.get(space);
    if (!now || created > now.created || (created === now.created && key.id > now.key.id))
      this.currentBySpace.set(space, { key, created });
  }

  current(space: string) {
    return this.currentBySpace.get(space)?.key;
  }

  get(id: string, space?: string) {
    if (space !== undefined) return this.bySpace.get(space)?.get(id);
    for (const keys of this.bySpace.values()) if (keys.has(id)) return keys.get(id);
    return undefined;
  }
}

export const newKey = (): Key => ({
  id: randomHex(16),
  bytes: crypto.getRandomValues(new Uint8Array(32)),
});
