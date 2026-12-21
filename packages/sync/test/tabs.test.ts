import "fake-indexeddb/auto";
import { expect, test, vi } from "vitest";
import { IdbStorage } from "../src/idb";
import { Client, MemoryKeyRing, newId, newKey } from "../src/index";
import { Tabs } from "../src/tabs";

const space = `s_${"1".repeat(32)}`;
const keys = new MemoryKeyRing();
keys.add(space, newKey());

async function tab(name: string) {
  const tabs = new Tabs(name);
  const client = new Client({
    storage: await IdbStorage.open(name),
    keys,
    transport: async () => {
      throw new Error("offline");
    },
    onChange: tabs.changed,
  });
  await client.load();
  tabs.attach(client);
  return { client, tabs };
}

test("other tabs see changed cells", async () => {
  const one = await tab("tabs");
  const two = await tab("tabs");
  const record = newId("t");
  await one.client.set([{ space, record, field: "note", value: "rent" }]);
  await vi.waitFor(() =>
    expect(two.client.replica.value({ space, record, field: "note" })).toBe("rent")
  );
  one.tabs.close();
  two.tabs.close();
});

test("messages that arrive while a tab loads are applied after", async () => {
  const one = await tab("loading");
  const tabs = new Tabs("loading");
  const record = newId("t");
  await one.client.set([{ space, record, field: "note", value: "early" }]);
  // The message arrives before the second tab has a client.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const client = new Client({
    storage: await IdbStorage.open("loading"),
    keys,
    transport: async () => {
      throw new Error("offline");
    },
  });
  tabs.attach(client);
  await vi.waitFor(() =>
    expect(client.replica.value({ space, record, field: "note" })).toBe("early")
  );
  one.tabs.close();
  tabs.close();
});

test("a snapshot covers changes other tabs told of", async () => {
  const one = await tab("told");
  const two = await tab("told");
  const record = newId("t");
  await two.client.set([{ space, record, field: "note", value: "theirs" }]);
  await vi.waitFor(() =>
    expect(one.client.replica.value({ space, record, field: "note" })).toBe("theirs")
  );
  await one.client.saveSnapshot();
  const three = await tab("told");
  expect(three.client.unsaved).toBe(0);
  for (const t of [one, two, three]) t.tabs.close();
});
