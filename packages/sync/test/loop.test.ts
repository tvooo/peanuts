import { expect, test } from "vitest";
import { type LoopState, SyncLoop, type SyncResult } from "../src/index";

function setup(results: SyncResult[]) {
  const states: LoopState[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  let calls = 0;
  const loop = new SyncLoop({
    sync: async () => results[Math.min(calls++, results.length - 1)] as SyncResult,
    onState: (s) => states.push(s),
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
  });
  return { loop, states, timers, calls: () => calls };
}

const offline: SyncResult = { ok: false, error: "network", retry: true };

test("retries after 1 s, doubling to 5 minutes, and starts over once synced", async () => {
  const { loop, timers } = setup([...Array(11).fill(offline), { ok: true }, offline]);
  // Each request stands for the timer firing
  for (let i = 0; i < 12; i++) await loop.request();
  expect(timers.map((t) => t.ms)).toEqual([
    1000, 2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000, 300000, 300000,
  ]);
  expect(loop.state).toEqual({ phase: "idle" });
  await loop.request();
  expect(timers.at(-1)?.ms).toBe(1000);
});

test("unauthorized asks to pair, and other errors stop", async () => {
  const unpaired = setup([{ ok: false, error: "unauthorized" }]);
  await unpaired.loop.request();
  expect(unpaired.loop.state).toEqual({ phase: "unpaired" });
  expect(unpaired.timers).toEqual([]);
  const stopped = setup([{ ok: false, error: "cursor_ahead" }]);
  await stopped.loop.request();
  expect(stopped.loop.state).toEqual({ phase: "stopped", error: "cursor_ahead" });
});

test("a request during a sync runs one more", async () => {
  const { loop, calls } = setup([{ ok: true }]);
  const first = loop.request();
  void loop.request();
  void loop.request();
  await first;
  expect(calls()).toBe(2);
});
