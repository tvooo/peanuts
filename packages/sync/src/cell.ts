import { compareUtf8, sha256Hex, utf8Length } from "./text";

export interface Cell {
  space: string;
  record: string;
  field: string;
  /** As stored and sent: ciphertext for encrypted cells. */
  value: string;
  hlc: string;
}
export type CellKey = Pick<Cell, "space" | "record" | "field">;

export const MAX_VALUE_BYTES = 65536;

export const compareBytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Whether `a` replaces `b`. */
export const wins = (a: Cell, b: Cell | undefined) =>
  !b || (compareBytes(a.hlc, b.hlc) || compareUtf8(a.value, b.value)) > 0;

export const keyOf = (c: CellKey) => `${c.space}/${c.record}/${c.field}`;
export const sameKey = (a: CellKey, b: CellKey) => keyOf(a) === keyOf(b);
export const plain = ({ space, record, field, value, hlc }: Cell): Cell => ({
  space,
  record,
  field,
  value,
  hlc,
});

export function assertWritable(c: Cell) {
  if (utf8Length(c.value) > MAX_VALUE_BYTES)
    throw new Error(`${c.field} is longer than ${MAX_VALUE_BYTES} bytes`);
}

export function randomHex(bytes: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}
export const newId = (prefix: string) => `${prefix}_${randomHex(16)}`;
export const newSpace = () => newId("s");
export const newNode = () => randomHex(8);
export const derivedId = (prefix: string, input: string) =>
  `${prefix}_${sha256Hex(input).slice(0, 32)}`;
export const isId = (prefix: string, v: unknown): v is string =>
  typeof v === "string" &&
  v.length === prefix.length + 33 &&
  v.startsWith(`${prefix}_`) &&
  /^[0-9a-f]{32}$/.test(v.slice(prefix.length + 1));
