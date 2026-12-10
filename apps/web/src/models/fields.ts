import { isId, isOrderKey } from "@peanuts/sync";
import { format } from "date-fns";

/** A record's value for a field; undefined if absent or unreadable */
export type Read = (field: string) => unknown;

/** Cell values by field, as a record holds them (docs/sync.md §9.2) */
export type Fields = Record<string, unknown>;

/** Readers: a value of the wrong shape reads as the default */
export const text = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
export const textOrNull = (v: unknown) => (typeof v === "string" ? v : null);
export const flag = (v: unknown) => v === true;
export const integer = (v: unknown, fallback = 0) =>
  Number.isSafeInteger(v) ? (v as number) : fallback;
export const oneOf = <T extends string>(v: unknown, values: readonly T[], fallback: T): T =>
  values.includes(v as T) ? (v as T) : fallback;
export const link = (v: unknown, prefix: string) => (isId(prefix, v) ? v : null);
export const orderKey = (v: unknown) => (isOrderKey(v) ? v : null);
export const texts = (v: unknown): string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string") ? v : [];

/** `2026-12-09` */
export function plainDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? v : null;
}

/** `2026-12` */
export const plainMonth = (v: unknown): string | null =>
  typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : null;

/** Local midnight of a plain date */
export function dateOf(date: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** Local midnight of a month's first day */
export function monthOf(month: string): Date {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(y, m - 1, 1);
}

export const toPlainDate = (date: Date) => format(date, "yyyy-MM-dd");
export const toPlainMonth = (date: Date) => format(date, "yyyy-MM");

/** Whether two values are the same cell value */
export const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
