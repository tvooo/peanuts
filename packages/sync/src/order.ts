import { generateKeyBetween } from "fractional-indexing";

export function isOrderKey(v: unknown): v is string {
  if (typeof v !== "string" || !/^[A-Za-z][0-9A-Za-z]+$/.test(v)) return false;
  const head = v.charCodeAt(0);
  const length = head >= 97 ? head - 97 + 2 : 90 - head + 2;
  return (
    v.length >= length && !(v.length > length && v.endsWith("0")) && v !== `A${"0".repeat(26)}`
  );
}

/** A key between two keys, `a < b`; null is an open end. */
export const between = (a: string | null, b: string | null): string => generateKeyBetween(a, b);

/**
 * Order keys to write so that an item lands at `index` of `siblings` (shown order, without the item).
 * Returns the item's key, and new keys for the fewest siblings that make room.
 */
export function orderAt<T>(
  siblings: { item: T; key: string | null }[],
  index: number
): { key: string; siblings: { item: T; key: string }[] } {
  // Shown order is ascending keys, possibly equal, then nulls.
  const n = siblings.length;
  const key = (i: number) => siblings[i]?.key ?? null;
  const usable = (from: number, to: number) => {
    const a = from < 0 ? null : key(from);
    const b = to >= n ? null : key(to);
    if ((from >= 0 && a === null) || (to < n && b === null)) return null;
    return a !== null && b !== null && a >= b ? null : { a, b };
  };
  for (let width = 0; width <= n; width++) {
    for (let before = 0; before <= width; before++) {
      const from = index - 1 - before;
      const to = index + width - before;
      if (from < -1 || to > n) continue;
      const room = usable(from, to);
      if (!room) continue;
      const written: { item: T; key: string }[] = [];
      let own = "";
      let last = room.a;
      for (let i = from + 1; i <= to; i++) {
        if (i === index) last = own = between(last, room.b);
        if (i < to) {
          last = between(last, room.b);
          written.push({ item: siblings[i]!.item, key: last });
        }
      }
      return { key: own, siblings: written };
    }
  }
  throw new Error("unreachable: rewriting every key always makes room");
}
