/**
 * Times encrypting, decrypting and editing a ledger file's records as cells.
 *
 *   npm run bench -w @peanuts/sync -- <ledger.json>
 */
import { readFileSync } from "node:fs";
import {
  type Cell,
  Client,
  derivedId,
  encode,
  formatHlc,
  MemoryKeyRing,
  MemoryStorage,
  newKey,
  newSpace,
  open,
  Replica,
  seal,
  UNREADABLE,
} from "../src/index";
import { ledgerWrites } from "./cells";

const file = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8"));
const space = newSpace();
const key = newKey();
const keys = new MemoryKeyRing();
keys.add(space, key);
const writes = ledgerWrites(file);

const time = <T>(label: string, fn: () => T): T => {
  const start = performance.now();
  const result = fn();
  console.log(`${label.padEnd(36)} ${(performance.now() - start).toFixed(0).padStart(6)} ms`);
  return result;
};

const node = "0123456789abcdef";
const plainCells: Cell[] = writes.map((w, i) => ({
  space,
  ...w,
  value: encode(w.value),
  hlc: formatHlc([1765000000000, i % 0xffff], node),
}));
const bytes = (cells: Cell[]) => cells.reduce((sum, c) => sum + c.value.length, 0);
console.log(`${plainCells.length} cells, ${(bytes(plainCells) / 1e6).toFixed(1)} MB of values`);

const wire = time("encrypt all", () => plainCells.map((c) => ({ ...c, value: seal(c, key) })));
console.log(`${(bytes(wire) / 1e6).toFixed(1)} MB encrypted`);

for (let run = 1; run <= 3; run++) {
  time(`load without encryption, run ${run}`, () => {
    const r = new Replica();
    r.batch(() => {
      for (const c of plainCells) r.put(c, { hlc: c.hlc, value: JSON.parse(c.value) });
    });
  });
  time(`load with decryption, run ${run}`, () => {
    const r = new Replica();
    r.batch(() => {
      for (const c of wire) {
        const text = open(c, keys);
        r.put(c, { hlc: c.hlc, value: text === undefined ? UNREADABLE : JSON.parse(text) });
      }
    });
  });
}

const storage = new MemoryStorage();
await storage.transaction(async (tx) => {
  for (const c of wire) await tx.put(c);
});
const timeAsync = async (label: string, fn: () => Promise<unknown>) => {
  const start = performance.now();
  await fn();
  console.log(`${label.padEnd(36)} ${(performance.now() - start).toFixed(0).padStart(6)} ms`);
};
const newClient = () =>
  new Client({
    storage,
    keys,
    transport: async () => {
      throw new Error("offline");
    },
  });

const client = newClient();
await timeAsync("Client.load, every cell", () => client.load());
await timeAsync("save the snapshot", () => client.saveSnapshot());
for (let run = 1; run <= 3; run++)
  await timeAsync(`Client.load from snapshot, run ${run}`, () => newClient().load());

const record = derivedId("t", "file|bench");
const edits = 200;
const editStart = performance.now();
for (let i = 0; i < edits; i++)
  await client.set([
    { space, record, field: "date", value: "2026-12-09" },
    { space, record, field: "postings", value: [{ envelope: null, amount: -i, note: "" }] },
  ]);
console.log(
  `${"one edit of two cells".padEnd(36)} ${((performance.now() - editStart) / edits).toFixed(2).padStart(6)} ms`
);
