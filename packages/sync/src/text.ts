import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const utf8 = (s: string) => encoder.encode(s);
export const fromUtf8 = (b: Uint8Array) => decoder.decode(b);
export const utf8Length = (s: string) => encoder.encode(s).length;

/** Compares by UTF-8 bytes, which is code point order. */
export function compareUtf8(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) {
      // Surrogates sort after the rest of the BMP.
      const xs = x >= 0xd800 && x <= 0xdfff;
      const ys = y >= 0xd800 && y <= 0xdfff;
      if (xs !== ys) return xs ? 1 : -1;
      return x < y ? -1 : 1;
    }
  }
  return Math.sign(a.length - b.length);
}

/** Replaces unpaired surrogates with U+FFFD. */
export const wellFormed = (s: string) =>
  s.replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, (m) => (m.length === 2 ? m : "�"));

export const sha256Hex = (s: string) => bytesToHex(sha256(utf8(s)));

/** A value's plaintext: JSON without whitespace, with well-formed strings. */
export const encode = (value: unknown): string => {
  const text = JSON.stringify(value, (_, v) => (typeof v === "string" ? wellFormed(v) : v));
  if (text === undefined) throw new Error("not a JSON value");
  return text;
};
