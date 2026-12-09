import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Cell } from "../src/index";
import * as core from "../src/index";

type Case = any;
const load = (name: string): Case[] =>
  JSON.parse(readFileSync(new URL(`../../../vectors/${name}.json`, import.meta.url), "utf8")).cases;

const asSet = (cells: Iterable<Cell>) =>
  [...cells].map(core.plain).sort((a, b) => core.compareBytes(core.keyOf(a), core.keyOf(b)));
/** Merges as storage does; values are what the cells hold, unencrypted. */
const merge = (cells: Cell[]) => {
  const merged = new Map<string, Cell>();
  for (const c of cells) if (core.wins(c, merged.get(core.keyOf(c)))) merged.set(core.keyOf(c), c);
  return merged;
};

const kinds: Record<string, (c: Case) => void | Promise<void>> = {
  tick: (c) => {
    const last = core.tick(c.last, c.wall);
    expect({ last: [...last], hlc: core.formatHlc(last, c.node) }).toEqual(c.expect);
  },
  observe: (c) => expect([...core.observe(c.last, c.hlc)]).toEqual(c.expect),
  offset: (c) => expect(core.offsetFor(c.device, c.server)).toBe(c.expect),
  hlcValid: (c) => expect(core.isHlc(c.hlc)).toBe(c.expect),
  compare: (c) => expect(core.compareBytes(c.a, c.b)).toBe(c.expect),
  merge: (c) => {
    for (const cells of [c.cells, [...c.cells].reverse()])
      expect(asSet(merge(cells).values())).toEqual(asSet(c.expect.cells));
  },
  between: (c) => expect(core.between(c.a, c.b)).toBe(c.expect),
  keyValid: (c) => expect(core.isOrderKey(c.key)).toBe(c.expect),
  id: (c) => expect(core.derivedId(c.prefix, c.input)).toBe(c.expect),
  clockAhead: (c) => {
    const merged = merge([...c.local, ...c.pulled]);
    const queued = c.outbox.map(([space, record, field]: string[]) =>
      merged.get(core.keyOf({ space, record, field } as core.CellKey))
    ) as Cell[];
    const greatest = c.pulled.reduce((l: core.Clock, p: Cell) => core.observe(l, p.hlc), [
      0, 0,
    ] as core.Clock);
    const { last, cells } = core.restampCells(queued, c.node, greatest, c.serverTime);
    for (const cell of cells) merged.set(core.keyOf(cell), cell);
    expect([...last]).toEqual(c.expect.last);
    expect(asSet(merged.values())).toEqual(asSet(c.expect.local));
    expect(queued.map((q) => core.plain(merged.get(core.keyOf(q)) as Cell))).toEqual(c.expect.push);
  },
  databaseChanged: async (c) => {
    const storage = new core.MemoryStorage();
    await storage.transaction(async (tx) => {
      for (const cell of c.local) await tx.put(cell);
      await tx.setMeta({
        ...(await tx.meta()),
        database: "e".repeat(32),
        cursors: { [c.local[0].space]: 9 },
      });
    });
    const requests: core.SyncRequest[] = [];
    const client = new core.Client({
      storage,
      keys: new core.MemoryKeyRing(),
      transport: async (request) => {
        requests.push(request);
        if (requests.length > 1) throw new Error("offline");
        return {
          status: 409,
          body: { error: "database_changed", database: "d".repeat(32), serverTime: 1 },
        };
      },
    });
    await client.load();
    await client.sync();
    expect(requests[1]?.database).toBe("d".repeat(32));
    expect(requests[1]?.cursors).toEqual(c.expect.cursors);
    expect(asSet(requests[1]?.push ?? [])).toEqual(asSet(c.expect.outbox));
  },
};

let ran = 0;
for (const file of ["clock", "merge", "order", "ids", "clock-ahead", "sync"]) {
  const cases = load(file);
  describe(file, () => {
    for (const c of cases) {
      // The server's cases run in Go.
      if (c.kind === "server") continue;
      ran++;
      test(c.id, () => {
        const run = kinds[c.kind];
        if (!run) throw new Error(`unknown kind ${c.kind}`);
        return run(c);
      });
    }
  });
}
test("every vector ran", () => expect(ran).toBeGreaterThan(70));
