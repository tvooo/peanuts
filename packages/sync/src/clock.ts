export type Clock = readonly [ms: number, counter: number];

export const MIN_HLC = "0000000000000-0000-0000000000000000";
const MAX_AHEAD_MS = 300000;

export const isHlc = (s: string) => /^[0-9]{13}-[0-9a-f]{4}-[0-9a-f]{16}$/.test(s);

export const formatHlc = ([ms, counter]: Clock, node: string) =>
  `${String(ms).padStart(13, "0")}-${counter.toString(16).padStart(4, "0")}-${node}`;

export const clockOf = (hlc: string): Clock => [
  Number(hlc.slice(0, 13)),
  Number.parseInt(hlc.slice(14, 18), 16),
];
export const nodeOf = (hlc: string) => hlc.slice(19);

export function tick([m, c]: Clock, wall: number): Clock {
  if (wall > m) return [wall, 0];
  return c === 0xffff ? [m + 1, 0] : [m, c + 1];
}

export const later = (a: Clock, b: Clock): Clock =>
  a[0] > b[0] || (a[0] === b[0] && a[1] >= b[1]) ? a : b;
export const observe = (last: Clock, hlc: string): Clock => later(last, clockOf(hlc));

export const offsetFor = (device: number, server: number) =>
  Math.abs(server - device) > 60000 ? server - device : 0;

export const needsRestamp = (hlc: string, node: string, serverTime: number) => {
  const [ms] = clockOf(hlc);
  return ms > serverTime + MAX_AHEAD_MS || (nodeOf(hlc) === node && ms > serverTime);
};
