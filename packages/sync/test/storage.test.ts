import "fake-indexeddb/auto";
import { describe, expect, test } from "vitest";
import { IdbStorage } from "../src/idb";
import { MemoryStorage, type Storage } from "../src/index";
import { contract, persistent } from "./contract";

let n = 0;
const suites: [string, () => () => Promise<Storage>, typeof contract][] = [
  [
    "memory",
    () => {
      const s = new MemoryStorage();
      return async () => s;
    },
    contract,
  ],
  [
    "fake IndexedDB",
    () => {
      const name = `contract-${n++}`;
      return () => IdbStorage.open(name);
    },
    { ...contract, ...persistent },
  ],
];
for (const [name, opener, cases] of suites) {
  describe(name, () => {
    for (const [title, run] of Object.entries(cases)) test(title, () => run(opener()));
  });
}

test("a newer schema in another tab closes the database", async () => {
  let closed = 0;
  await IdbStorage.open("versions", () => closed++);
  const request = indexedDB.open("versions", 99);
  await new Promise((resolve) => {
    request.onsuccess = resolve;
  });
  expect(closed).toBe(1);
});
