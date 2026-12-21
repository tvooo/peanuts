import { type Cell, emptyMeta, type OutboxEntry, type Storage } from "../src/index";

/** What any storage must do. `open` opens the same data each time. */
export type Open = () => Promise<Storage>;

const A = `s_${"a".repeat(32)}`;
const B = `s_${"b".repeat(32)}`;
const cell = (record: string, field: string, value: string, space = A): Cell => ({
  space,
  record,
  field,
  value,
  hlc: "0000000000001-0000-00000000000000aa",
});
const entry = ({ space, record, field, hlc }: Cell): OutboxEntry => ({ space, record, field, hlc });

const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, canonical(x)])
        )
      : v;
export function equal(got: unknown, want: unknown, what = "") {
  const [a, b] = [got, want].map((v) => JSON.stringify(canonical(v)));
  if (a !== b) throw new Error(`${what}: got ${a?.slice(0, 500)}, want ${b?.slice(0, 500)}`);
}
const byKey = (cells: Cell[]) =>
  cells.map((c) => `${c.space}/${c.record}/${c.field}=${c.value}`).sort();

export const contract: Record<string, (open: Open) => Promise<void>> = {
  "cells of a record are kept apart": async (open) => {
    const s = await open();
    await s.transaction(async (tx) => {
      await tx.put(cell("t_1", "title", "one"));
      await tx.put(cell("t_1", "notes", "two"));
      await tx.put(cell("t_2", "title", "three"));
      equal(await tx.get(cell("t_1", "title", "")), cell("t_1", "title", "one"), "own write");
    });
    await s.transaction(async (tx) => {
      equal(await tx.get(cell("t_1", "notes", "")), cell("t_1", "notes", "two"), "get");
      equal((await tx.get(cell("t_1", "other", ""))) ?? null, null, "absent field");
      equal((await tx.get(cell("t_1", "title", "", B))) ?? null, null, "other space");
      equal(
        [await tx.hasRecord(A, "t_1"), await tx.hasRecord(B, "t_1")],
        [true, false],
        "hasRecord"
      );
      equal((await tx.all()).length, 3, "all");
    });
  },

  "a later put replaces the cell": async (open) => {
    const s = await open();
    await s.transaction((tx) => tx.put(cell("t_1", "title", "old")));
    await s.transaction(async (tx) => {
      await tx.put(cell("t_1", "title", "new"));
      equal(byKey(await tx.all()), byKey([cell("t_1", "title", "new")]), "all in the transaction");
    });
  },

  "parallel puts to one record all last": async (open) => {
    const s = await open();
    const cells = Array.from({ length: 20 }, (_, i) => cell("t_1", `f${i}`, `${i}`));
    await s.transaction(async (tx) => void (await Promise.all(cells.map((c) => tx.put(c)))));
    equal(byKey(await s.transaction((tx) => tx.all())), byKey(cells));
  },

  "a failed transaction changes nothing": async (open) => {
    const s = await open();
    const before = await s.transaction(async (tx) => {
      await tx.put(cell("t_1", "title", "kept"));
      await tx.enqueue(entry(cell("t_1", "title", "")));
      return { cells: await tx.all(), outbox: await tx.outbox(), meta: await tx.meta() };
    });
    let failed = false;
    await s
      .transaction(async (tx) => {
        await tx.put(cell("t_1", "title", "lost"));
        await tx.put(cell("t_2", "title", "lost"));
        await tx.dropSpace(A);
        await tx.enqueue(entry(cell("t_2", "title", "")));
        await tx.setMeta({ ...(await tx.meta()), database: "lost" });
        throw new Error("stop");
      })
      .catch(() => (failed = true));
    equal(failed, true, "rejects");
    const after = await s.transaction(async (tx) => ({
      cells: await tx.all(),
      outbox: await tx.outbox(),
      meta: await tx.meta(),
    }));
    equal(after, before);
  },

  "the outbox keeps insertion order": async (open) => {
    const s = await open();
    const [a, b, c] = ["1", "2", "3"].map((n) => entry(cell(`t_${n}`, "title", "")));
    await s.transaction(async (tx) => {
      for (const e of [a!, b!, c!]) await tx.enqueue(e);
    });
    await s.transaction((tx) => tx.enqueue({ ...a!, hlc: "later" }));
    equal(
      await s.transaction((tx) => tx.outbox()),
      [b, c, { ...a, hlc: "later" }],
      "a rewritten entry moves to the end"
    );
    await s.transaction((tx) => tx.reclock(b!, "new"));
    equal(
      await s.transaction((tx) => tx.outbox()),
      [{ ...b, hlc: "new" }, c, { ...a, hlc: "later" }],
      "reclock keeps the place"
    );
    await s.transaction(async (tx) => {
      await tx.dequeue(c!);
      await tx.dequeue(entry(cell("t_9", "title", "")));
      equal((await tx.outbox()).length, 2, "own dequeue");
    });
    await s.transaction((tx) => tx.enqueue(c!));
    equal(await s.transaction((tx) => tx.outbox()), [
      { ...b, hlc: "new" },
      { ...a, hlc: "later" },
      c,
    ]);
  },

  "dropping a space leaves the others": async (open) => {
    const s = await open();
    const kept = cell("t_1", "title", "kept", B);
    await s.transaction(async (tx) => {
      for (const c of [cell("t_1", "title", "x"), cell("t_2", "title", "y"), kept]) {
        await tx.put(c);
        await tx.enqueue(entry(c));
      }
    });
    await s.transaction(async (tx) => {
      await tx.put(cell("t_3", "title", "z"));
      await tx.dropSpace(A);
      equal(await tx.hasRecord(A, "t_3"), false, "own write dropped");
    });
    await s.transaction(async (tx) => {
      equal(await tx.all(), [kept]);
      equal(await tx.outbox(), [entry(kept)]);
    });
    await s.transaction(async (tx) => {
      await tx.dropSpace(B);
      await tx.put(cell("t_1", "title", "again", B));
    });
    equal(
      await s.transaction((tx) => tx.all()),
      [cell("t_1", "title", "again", B)],
      "written after dropping"
    );
  },

  "meta lasts, and its node stays the same": async (open) => {
    const s = await open();
    const { node } = await s.transaction((tx) => tx.meta());
    equal(/^[0-9a-f]{16}$/.test(node), true, "node");
    const meta = { ...emptyMeta(), node, database: "d", cursors: { [A]: 4 } };
    await s.transaction((tx) => tx.setMeta(meta));
    equal(await s.transaction((tx) => tx.meta()), meta);
  },

  "transactions run one after another": async (open) => {
    const s = await open();
    const count = async () => {
      await s.transaction(async (tx) => {
        const meta = await tx.meta();
        await tx.get(cell("t_1", "title", ""));
        await tx.setMeta({ ...meta, offset: meta.offset + 1 });
      });
    };
    await Promise.all(Array.from({ length: 30 }, count));
    equal((await s.transaction((tx) => tx.meta())).offset, 30);
  },

  "writing transactions take one version each, and stamp their records": async (open) => {
    const s = await open();
    const [title, notes, other] = [
      cell("t_1", "title", "a"),
      cell("t_1", "notes", "b"),
      cell("t_2", "title", "c"),
    ];
    const first = await s.transaction(async (tx) => {
      await tx.put(title);
      await tx.put(notes);
      return tx.version();
    });
    await s.transaction((tx) => tx.get(title));
    const second = await s.transaction(async (tx) => {
      await tx.put(other);
      return tx.version();
    });
    equal([first, second, await s.transaction((tx) => tx.latest())], [1, 2, 2], "versions");
    const since = (v: number) => s.transaction(async (tx) => byKey(await tx.changedSince(v)));
    equal(await since(0), byKey([title, notes, other]), "since 0");
    equal(await since(1), byKey([other]), "since 1");
    await s.transaction((tx) => tx.put({ ...title, value: "a2" }));
    equal(await since(2), byKey([{ ...title, value: "a2" }, notes]), "a whole record");
    await s
      .transaction(async (tx) => {
        await tx.put(cell("t_3", "title", "d"));
        throw new Error("stop");
      })
      .catch(() => {});
    equal(await s.transaction((tx) => tx.latest()), 3, "a failed transaction takes none");
  },

  "a snapshot is kept only if newer, and not older than a dropped space": async (open) => {
    const s = await open();
    const snapshot = (version: number, n: number) => ({
      version,
      iv: new Uint8Array(12),
      data: new Uint8Array([n]),
    });
    const stored = () => s.transaction(async (tx) => (await tx.snapshot())?.data[0]);
    await s.transaction((tx) => tx.setSnapshot(snapshot(2, 1)));
    await s.transaction((tx) => tx.setSnapshot(snapshot(1, 2)));
    await s.transaction((tx) => tx.setSnapshot(snapshot(2, 3)));
    equal(await stored(), 1, "older and equal ones are ignored");
    await s.transaction((tx) => tx.put(cell("t_1", "title", "a")));
    const dropped = await s.transaction(async (tx) => {
      await tx.dropSpace(A);
      return tx.version();
    });
    equal(await stored(), undefined, "dropping discards it");
    await s.transaction((tx) => tx.setSnapshot(snapshot(dropped - 1, 4)));
    equal(await stored(), undefined, "one from before the drop is refused");
    await s.transaction((tx) => tx.setSnapshot(snapshot(dropped, 5)));
    equal(await stored(), 5, "one from the drop on is kept");
  },
};

/** For storage that outlives its connection. */
export const persistent: typeof contract = {
  "a second connection sees the data and node, and shares the order of transactions": async (
    open
  ) => {
    const one = await open();
    const two = await open();
    const c = cell("t_1", "title", "x");
    await one.transaction(async (tx) => {
      await tx.put(c);
      await tx.enqueue(entry(c));
    });
    equal(await two.transaction((tx) => tx.all()), [c], "cells");
    equal(await two.transaction((tx) => tx.outbox()), [entry(c)], "outbox");
    equal(
      (await two.transaction((tx) => tx.meta())).node,
      (await one.transaction((tx) => tx.meta())).node,
      "node"
    );
    const count = (s: Storage) =>
      s.transaction(async (tx) => {
        const meta = await tx.meta();
        await tx.setMeta({ ...meta, offset: meta.offset + 1 });
      });
    await Promise.all(Array.from({ length: 40 }, (_, i) => count(i % 2 ? one : two)));
    equal((await one.transaction((tx) => tx.meta())).offset, 40, "increments");
  },

  "the device key lasts": async (open) => {
    const iv = new Uint8Array(12);
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await (await open()).deviceKey(),
      iv
    );
    const opened = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      await (await open()).deviceKey(),
      sealed
    );
    equal(new Uint8Array(opened).length, 12);
  },
};
