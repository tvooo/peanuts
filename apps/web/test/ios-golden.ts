/// <reference types="node" />
// Writes the iOS core's golden figures: the cells of each sample ledger, of an edge-case ledger, and of anon-budget.json
// where it's checked out, with what Ledger computes from them. `npm run ios:golden` from the root.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { compareBytes, derivedId, MemoryStorage, MIN_HLC, type Write } from "@peanuts/sync";
import { test, vi } from "vitest";
import { addNewEntries } from "@/features/budget/newEntries";
import type { Account } from "@/models/Account";
import { Budget, BudgetCategory, INFLOW_ID } from "@/models/Budget";
import { Ledger } from "@/models/Ledger";
import { Payee } from "@/models/Payee";
import { importLedger, openSession } from "@/models/session";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";

const TODAY = "2026-12-09";
const root = new URL("../../../", import.meta.url).pathname;
const out = `${root}apps/ios/PeanutsCore/Tests/PeanutsCoreTests/golden/`;

/** A ledger file imported as the web app imports it, with occurrences generated up to `TODAY` */
async function imported(file: unknown) {
  let today = TODAY;
  const session = await openSession(new MemoryStorage(), { today: () => today });
  const space = await importLedger(session, file);
  await session.client.generate();
  const ledger = new Ledger(session.client, space, { me: session.me.fingerprint, today: TODAY });
  /** Generates as a device whose date is `date` */
  const generateOn = async (date: string) => {
    today = date;
    await session.client.generate();
    today = TODAY;
  };
  return { ledger, session, space, generateOn };
}

type Imported = Awaited<ReturnType<typeof imported>>;

/** The starter sample with links that read as null, orphans, odd values, and occurrences hidden by both rules */
async function edge() {
  const it = await imported(JSON.parse(readFileSync(`${root}samples/starter.json`, "utf8")));
  const { ledger, session, space } = it;
  const id = (prefix: string, old: string) => derivedId(prefix, `file|${old}`);
  const set = (record: string, fields: Record<string, unknown>) =>
    session.client.set(
      Object.entries(fields).map(([field, value]): Write => ({ space, record, field, value }))
    );
  const created = Date.UTC(2026, 11, 1);
  const giro = id("a", "acc2");
  const pension = id("a", "acc4");

  // Links that read as null: a payee, an envelope with postings and moves, a group, an account
  const payee = ledger.transactions.find((t) => t.payee)?.payee?.id as string;
  await set(payee, { deleted: true });
  await set(id("b", "env9"), { deleted: true });
  await set(id("g", "grp8"), { deleted: true });
  await set(id("a", "acc3"), { deleted: true });
  await set(id("b", "env7"), { archived: true, favorite: true });

  // Transfers across account types, with and without an envelope
  await set(derivedId("x", "edge|out"), {
    date: "2026-12-05",
    from: giro,
    to: pension,
    amount: 5000,
    envelope: id("b", "env10"),
    created,
  });
  await set(derivedId("x", "edge|in"), {
    date: "2026-11-20",
    from: pension,
    to: giro,
    amount: 1234,
    toStatus: "cleared",
    created,
  });
  // Odd transactions: a posting of the wrong shape, no date, in the future, a missing envelope, a non-ID account
  const posting = (envelope: string | null, amount: unknown) => ({ envelope, amount, note: "" });
  await set(derivedId("t", "edge|bad"), {
    account: giro,
    date: "2026-12-02",
    postings: [posting(null, 1.5)],
    created,
  });
  await set(derivedId("t", "edge|undated"), {
    account: giro,
    postings: [posting(id("b", "env10"), -700)],
    created,
  });
  await set(derivedId("t", "edge|future"), {
    account: giro,
    date: "2026-12-20",
    postings: [posting(id("b", "env10"), -900)],
    status: "cleared",
    created,
  });
  await set(derivedId("t", "edge|nowhere"), {
    account: giro,
    date: "2026-12-04",
    postings: [posting(derivedId("b", "edge|none"), -300), posting(INFLOW_ID, 300)],
    created,
  });
  await set(derivedId("t", "edge|orphan"), {
    account: "Girokonto",
    date: "2026-12-04",
    postings: [posting(null, -100)],
    created,
  });
  // Moves: without a month, not positive, and from an envelope that isn't live
  await set(derivedId("m", "edge|nomonth"), { to: id("b", "env6"), amount: 100, created });
  await set(derivedId("m", "edge|negative"), {
    to: id("b", "env6"),
    amount: -500,
    month: "2026-12",
    created,
  });
  await set(derivedId("m", "edge|deleted"), {
    from: id("b", "env9"),
    to: id("b", "env6"),
    amount: 2500,
    month: "2027-01",
    created,
  });
  // Moves with a note, and two made at once
  await set(derivedId("m", "edge|noted"), {
    from: INFLOW_ID,
    to: id("b", "env6"),
    amount: 700,
    month: "2026-12",
    note: "Birthday",
    created,
  });
  await set(derivedId("m", "edge|same"), {
    from: id("b", "env6"),
    to: id("b", "env10"),
    amount: 300,
    month: "2026-12",
    created,
  });

  // A note, and goals: two on one envelope (the newer counts), an archived one, one on an archived envelope and one
  // on an envelope that isn't live
  await set(id("b", "env6"), { note: "Groceries and household", favorite: true });
  const goal = (name: string, fields: Record<string, unknown>) =>
    set(derivedId("o", `edge|${name}`), { type: "available", created, ...fields });
  await goal("older", { envelope: id("b", "env6"), target: 10000 });
  await goal("newer", {
    envelope: id("b", "env6"),
    type: "monthly_assignment",
    target: 5000,
    created: created + 1,
  });
  await goal("archived", {
    envelope: id("b", "env10"),
    target: 100,
    archived: true,
    created: created + 2,
  });
  await goal("archived-envelope", { envelope: id("b", "env7"), target: 20000 });
  await goal("not-live", { envelope: id("b", "env9"), target: 30000 });

  // Occurrences (§9.5). A device ahead generates more upcoming ones: the earliest untouched one shows, unless
  // another upcoming one was edited (rule 2). A new rule makes untouched ones on its old dates stale (rule 1).
  const template = (name: string, rule: Record<string, unknown>) =>
    set(derivedId("r", `edge|${name}`), {
      rule: { every: 1, weekdays: null, day: null, end: null, ...rule },
      account: giro,
      envelope: id("b", "env10"),
      amount: -1000,
      created,
    });
  const occurrence = (name: string, date: string) =>
    derivedId("t", `occurrence|${derivedId("r", `edge|${name}`)}|${date}`);
  await template("weekly", { unit: "week", weekdays: [1, 4], start: "2026-12-01" });
  await template("edited", { unit: "month", day: 25, start: "2026-12-01" });
  await template("stale", { unit: "month", start: "2026-10-05" });
  const rent = id("r", "rec21");
  await set(rent, {
    rule: { every: 1, unit: "month", weekdays: null, day: 15, start: "2026-12-01", end: null },
  });
  await it.generateOn(TODAY);
  await it.generateOn("2027-02-20");
  await set(derivedId("t", `occurrence|${rent}|2027-02-15`), { status: "cleared" });
  await set(occurrence("edited", "2027-01-25"), { status: "cleared" });
  await template("stale", { unit: "month", day: 20, start: "2026-11-01" });
  return it;
}

const plain = (date: Date | null) =>
  date &&
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** What the iOS core reads, and what it must compute from it */
function golden({ ledger, session, space }: Imported) {
  const { replica } = session.client;
  const records: Record<string, Record<string, unknown>> = {};
  const untouched: string[] = [];
  for (const id of [...replica.recordIds(space)].sort(compareBytes)) {
    if (id.startsWith("k_") || id.startsWith("u_")) continue;
    const fields: Record<string, unknown> = {};
    let touched = false;
    for (const [field, entry] of replica.record(space, id) ?? []) {
      fields[field] = entry.value;
      if (entry.hlc !== MIN_HLC) touched = true;
    }
    records[id] = fields;
    if (!touched) untouched.push(id);
  }

  const active = ledger.budgets.filter((b) => !b.isArchived);
  const sections = [
    ...ledger.budgetCategories.map((c) => ({
      group: c.id as string | null,
      name: c.name,
      envelopes: active.filter((b) => b.budgetCategory === c),
    })),
    { group: null, name: "No group", envelopes: active.filter((b) => !b.budgetCategory) },
  ]
    .filter((s) => s.group !== null || s.envelopes.length > 0)
    .map((s) => [s.group, s.name, s.envelopes.map((b) => [b.id, b.name])]);

  // From the first month with an entry or move to the month after the last one, or after today's
  const months = new Set([TODAY.slice(0, 7)]);
  for (const t of [...ledger.transactions, ...ledger.transfers])
    if (t.date) months.add(plain(t.date)!.slice(0, 7));
  for (const m of ledger.moves) months.add(plain(m.month)!.slice(0, 7));
  const index = (month: string) => {
    const [y, m] = month.split("-").map(Number) as [number, number];
    return y * 12 + m - 1;
  };
  const sorted = [...months].sort();
  const inflow = ledger.getInflowBudget();
  const budget: Record<string, unknown> = {};
  for (let i = index(sorted[0]!); i <= index(sorted.at(-1)!) + 1; i++) {
    const d = new Date(Math.floor(i / 12), i % 12, 1);
    const figures = (b: Budget) => [
      ledger.budgetAssignedForMonth(b, d),
      ledger.budgetActivityForMonth(b, d),
      ledger.budgetAvailableForMonth(b, d),
    ];
    budget[plain(d)!.slice(0, 7)] = [
      ledger.availableToBudget(d),
      inflow ? figures(inflow).slice(1) : null,
      [ledger.assignedForMonth(d), ledger.inflowAfterMonth(d) - ledger.assignedAfterMonth(d)],
      ledger.budgets.map(figures),
    ];
  }

  // Each envelope's moves in the months it has some, as the envelope sees them
  const moves: Record<string, unknown[]> = {};
  for (const month of [...new Set(ledger.moves.map((m) => plain(m.month)!.slice(0, 7)))].sort()) {
    const d = new Date(Math.floor(index(month) / 12), index(month) % 12, 1);
    moves[month] = ledger.budgets.flatMap((b) => {
      const list = ledger.movesFor(b, d);
      return list.length === 0
        ? []
        : [
            [
              b.id,
              list.map((m) => [
                m.id,
                m.otherThan(b)?.id ?? null,
                m.amountFor(b),
                m.note,
                m.created,
              ]),
            ],
          ];
    });
  }

  // Registers newest first: undated first, then by date, then the later made, then by ID
  type Row = [string, string | null, string, string, string, number, boolean, boolean, number];
  const register: unknown[] = [];
  for (const account of ledger.accounts) {
    const transactions = ledger.transactions
      .filter((t) => t.account === account)
      .map((t): Row => {
        const b = t.postings[0]?.budget ?? null;
        const envelope = t.isSplit
          ? `Split (${t.postings.length})`
          : !t.needsCategory || !b
            ? ""
            : b.isToBeBudgeted
              ? "Inflow"
              : b.name;
        const note = t.isSplit ? "" : (t.postings[0]?.note ?? "");
        const cleared = t.status === "cleared";
        return [
          t.id,
          plain(t.date),
          t.payee?.name ?? "",
          envelope,
          note,
          t.amount,
          cleared,
          t.isIncomplete,
          t.created ?? 0,
        ];
      });
    const transfers = ledger.transfers
      .filter((x) => x.fromAccount === account || x.toAccount === account)
      .map((x): Row => {
        const inbound = x.toAccount === account;
        return [
          x.id,
          plain(x.date),
          (inbound ? x.fromAccount : x.toAccount)?.name ?? "",
          x.isCrossType ? (x.budget?.name ?? "Uncategorized") : "Transfer",
          x.note,
          inbound ? x.amount : -x.amount,
          (inbound ? x.toStatus : x.fromStatus) === "cleared",
          false,
          x.created ?? 0,
        ];
      });
    const rows = [...transactions, ...transfers].sort((a, b) =>
      a[1] !== b[1]
        ? a[1] === null
          ? -1
          : b[1] === null
            ? 1
            : compareBytes(b[1], a[1])
        : b[8] - a[8] || compareBytes(b[0], a[0])
    );
    for (const r of rows) register.push([account.id, ...r.slice(0, 8)]);
  }

  return {
    today: TODAY,
    name: ledger.name,
    untouched,
    hidden: [...ledger.hiddenOccurrences].sort(compareBytes),
    orphans: ledger.orphanCount,
    accounts: ledger.accounts.map((a) => [
      a.id,
      a.name,
      a.type,
      a.archived,
      ledger.getAccountBalance(a),
      ledger.getClearedAccountBalance(a),
      a.uncategorizedTransactionCount,
    ]),
    sections,
    archived: ledger.archivedBudgets.map((b) => b.id),
    envelopes: ledger.budgets.map((b) => b.id),
    details: ledger.budgets.map((b) => [
      b.id,
      b.note,
      b.goal && [b.goal.id, b.goal.type, b.goal.targetAmount],
    ]),
    savings: ledger.savingsGoals.map((g) => g.id),
    favorites: ledger.favoritedBudgets.map((b) => b.id),
    payees: ledger.payees
      .map((p) => [p.id, p.name, ledger.getLastBudgetForPayee(p.id)?.id ?? null])
      .sort((a, b) => compareBytes(a[0] as string, b[0] as string)),
    budget,
    moves,
    register,
    records,
  };
}

/** Entries and moves made on the starter sample as the web makes them, with the cells written */
async function made() {
  const { session, space } = await imported(
    JSON.parse(readFileSync(`${root}samples/starter.json`, "utf8"))
  );
  const now = Date.UTC(2026, 11, 9, 11);
  let written: Write[] = [];
  const client = {
    replica: session.client.replica,
    generate: () => session.client.generate(),
    set: (writes: Write[]) => {
      written.push(...writes);
      return session.client.set(writes);
    },
  };
  const ledger = new Ledger(client, space, {
    me: session.me.fingerprint,
    today: TODAY,
    now: () => now,
  });
  const old = (prefix: string, id: string) => derivedId(prefix, `file|${id}`);
  const giro = ledger.getAccountByID(old("a", "acc2"))!;
  const pension = ledger.getAccountByID(old("a", "acc4"))!;
  const payee = ledger.payees.find((p) => ledger.getLastBudgetForPayee(p.id))!;
  // The sample's own, before the cases add any
  const samplePayees = [...ledger.payees];
  const sampleTransactions = [...ledger.transactions];
  const sampleTransfers = [...ledger.transfers];
  const cases: Record<string, unknown>[] = [];
  /** `ids`: the IDs the iOS core is to use, by prefix; by default those of the records written */
  const record = async (
    input: Record<string, unknown>,
    act: () => void,
    ids?: Record<string, string>
  ) => {
    written = [];
    act();
    await ledger.settled();
    const cells = written.map((w) => [w.record, w.field, w.value]);
    cells.sort((a, b) => compareBytes(`${a[0]}/${a[1]}`, `${b[0]}/${b[1]}`));
    ids ??= Object.fromEntries(written.map((w) => [w.record.split("_")[0], w.record]));
    cases.push({ ...input, ids, now, writes: cells });
  };

  const entry = (
    name: string,
    e: {
      account: Account;
      payee?: Payee | null;
      transferTo?: Account;
      envelope?: Budget | null;
      amount: number;
      note?: string;
      cleared?: boolean;
    }
  ) => {
    const ids = {
      t: derivedId("t", `made|${name}`),
      x: derivedId("x", `made|${name}`),
      p: derivedId("p", `made|${name}`),
    };
    const isNew = e.payee && !ledger.isLive(e.payee);
    const input = {
      kind: "entry",
      name,
      account: e.account.id,
      date: TODAY,
      payee: e.transferTo
        ? { account: e.transferTo.id }
        : e.payee
          ? isNew
            ? { new: e.payee.name }
            : { existing: e.payee.id }
          : null,
      envelope: e.envelope?.id ?? null,
      amount: e.amount,
      note: e.note ?? "",
      cleared: e.cleared ?? false,
    };
    return record(
      input,
      () =>
        ledger.act(() => {
          if (e.transferTo) {
            const out = e.amount < 0;
            const x = new Transfer({ ledger, id: ids.x });
            x.date = new Date(`${TODAY}T00:00`);
            x.fromAccount = out ? e.account : e.transferTo;
            x.toAccount = out ? e.transferTo : e.account;
            x.amount = Math.abs(e.amount);
            x.note = e.note ?? "";
            x.budget = x.isCrossType ? (e.envelope ?? null) : null;
            if (e.cleared) {
              if (out) x.fromStatus = "cleared";
              else x.toStatus = "cleared";
            }
            addNewEntries(ledger, x);
            ledger.add(x);
            return;
          }
          const t = new Transaction({ ledger, id: ids.t });
          t.account = e.account;
          t.date = new Date(`${TODAY}T00:00`);
          t.payee = e.payee ?? null;
          const posting = new TransactionPosting({ ledger });
          posting.budget = e.account.type === "tracking" ? null : (e.envelope ?? null);
          posting.amount = e.amount;
          posting.note = e.note ?? "";
          t.postings = [posting];
          if (e.cleared) t.status = "cleared";
          addNewEntries(ledger, t);
          ledger.add(t);
        }),
      ids
    );
  };
  const named = (name: string, id: string) => {
    const p = new Payee({ ledger, id });
    p.name = name;
    return p;
  };
  const envelope = ledger.getLastBudgetForPayee(payee.id)!;
  await entry("existing", { account: giro, payee, envelope, amount: -1234 });
  await entry("new", {
    account: giro,
    payee: named('Bäckerei "Schmidt"', derivedId("p", "made|new")),
    envelope,
    amount: -450,
    note: "Brötchen",
    cleared: true,
  });
  await entry("same name", {
    account: giro,
    payee: named(` ${payee.name.toUpperCase()} `, derivedId("p", "made|same name")),
    amount: 2000,
  });
  await entry("no payee", { account: giro, amount: 0 });
  await entry("tracking", { account: pension, payee, envelope, amount: -300 });
  await entry("transfer out", {
    account: giro,
    transferTo: pension,
    envelope,
    amount: -5000,
    note: "Savings",
    cleared: true,
  });
  await entry("transfer in", { account: giro, transferTo: pension, amount: 1500, cleared: true });

  const inflow = ledger.getInflowBudget()!;
  const move = (name: string, from: Budget, to: Budget, amount: number, note: string) => {
    const input = {
      kind: "move",
      name,
      from: from.id,
      to: to.id,
      month: "2026-12",
      amount,
      note,
      by: session.me.fingerprint,
    };
    return record(input, () => ledger.moveAssigned(from, to, new Date(2026, 11, 1), amount, note));
  };
  await move("assign", inflow, envelope, 5000, "");
  await move("back", inflow, envelope, -700, "Too much");

  /** Edits an entry as the web's table does, with the values the iOS core is given; `undo`: the fields' values before */
  const edit = async <E extends Transaction | Transfer>(
    name: string,
    original: E,
    entry: {
      account: Account;
      date: string;
      payee: unknown;
      envelope?: Budget | null;
      amount: number;
      note?: string;
      cleared: boolean;
    },
    change: (draft: E) => void
  ) => {
    const before = original.toFields();
    const input = {
      kind: "edit",
      name,
      record: original.id,
      ...entry,
      account: entry.account.id,
      envelope: entry.envelope?.id ?? null,
      note: entry.note ?? "",
    };
    await record(
      input,
      () =>
        ledger.act(() => {
          const draft = original.clone() as E;
          change(draft);
          addNewEntries(ledger, draft);
          ledger.save(original, draft);
        }),
      { p: derivedId("p", `made|${name}`) }
    );
    const made = cases[cases.length - 1]!;
    made.undo = (made.writes as string[][])
      .filter((w) => w[0] === original.id)
      .map((w) => [w[0], w[1], before[w[1]!]]);
  };
  const day = (date: string) => new Date(`${date}T00:00`);
  const plainOne = sampleTransactions.find(
    (t) =>
      !t.isSplit && t.account === giro && t.payee && t.postings[0]?.budget && t.status === "open"
  )!;
  const otherEnvelope = ledger.activeBudgets.find((b) => b !== plainOne.postings[0]!.budget)!;
  await edit(
    "edit",
    plainOne,
    {
      account: giro,
      date: "2026-12-08",
      payee: { new: "Wochenmarkt" },
      envelope: otherEnvelope,
      amount: -999,
      note: "Edited",
      cleared: true,
    },
    (d) => {
      d.date = day("2026-12-08");
      d.payee = named("Wochenmarkt", derivedId("p", "made|edit"));
      d.postings[0]!.amount = -999;
      d.postings[0]!.note = "Edited";
      d.postings[0]!.budget = otherEnvelope;
      d.status = "cleared";
    }
  );
  const split = sampleTransactions.find((t) => t.isSplit)!;
  const otherPayee = samplePayees.find((p) => p !== split.payee)!;
  await edit(
    "edit split",
    split,
    {
      account: split.account!,
      date: "2026-12-04",
      payee: { existing: otherPayee.id },
      amount: split.amount,
      cleared: true,
    },
    (d) => {
      d.date = day("2026-12-04");
      d.payee = otherPayee;
      d.status = "cleared";
    }
  );
  const contribution = sampleTransfers.find((x) => x.toAccount === pension)!;
  await edit(
    "edit transfer",
    contribution,
    {
      account: giro,
      date: "2026-12-04",
      payee: { account: pension.id },
      envelope: otherEnvelope,
      amount: -12000,
      note: "More",
      cleared: true,
    },
    (d) => {
      d.date = day("2026-12-04");
      d.amount = 12000;
      d.note = "More";
      d.budget = otherEnvelope;
      d.fromStatus = "cleared";
    }
  );
  const emptied = sampleTransfers.find(
    (x) => x.toAccount === giro && x.fromAccount?.type === "budget"
  )!;
  const wallet = emptied.fromAccount!;
  await edit(
    "edit transfer back",
    emptied,
    {
      account: giro,
      date: plain(emptied.date)!,
      payee: { account: wallet.id },
      amount: -2500,
      note: emptied.note,
      cleared: emptied.toStatus === "cleared",
    },
    (d) => {
      d.fromAccount = giro;
      d.toAccount = wallet;
      d.amount = 2500;
    }
  );

  const gone = sampleTransactions.find((t) => t !== plainOne && t !== split)!;
  await record({ kind: "delete", name: "delete", record: gone.id }, () => ledger.remove(gone), {});
  written = [];
  ledger.restore(gone);
  await ledger.settled();
  cases[cases.length - 1]!.undo = written.map((w) => [w.record, w.field, w.value]);

  // As the new-envelope dialog makes them, from the name typed; each in a group the others leave alone
  const envelopeIn = (name: string, label: string, group: BudgetCategory | null) => {
    const budget = new Budget({ ledger, id: derivedId("b", `made|${name}`) });
    budget.name = label.trim();
    budget.budgetCategory = group;
    const input = { kind: "envelope", name, label, group: group?.id ?? null };
    return record(input, () => ledger.addBudget(budget), { b: budget.id });
  };
  await envelopeIn("envelope", "Geschenke", ledger.budgetCategories[0]!);
  await envelopeIn("envelope without a group", " Urlaub ", null);
  const group = new BudgetCategory({ ledger, id: derivedId("g", "made|group") });
  group.name = "Haustier";
  await record(
    { kind: "group", name: "group", label: "Haustier " },
    () => ledger.addBudgetCategory(group),
    {
      g: group.id,
    }
  );

  const unstarred = ledger.activeBudgets.find((b) => !b.isFavorited)!;
  await record({ kind: "favorite", name: "favorite", record: unstarred.id, favorite: true }, () =>
    unstarred.setIsFavorited(true)
  );
  written = [];
  unstarred.setIsFavorited(false);
  await ledger.settled();
  cases[cases.length - 1]!.undo = written.map((w) => [w.record, w.field, w.value]);
  return cases;
}

/** One line per record, month and row, so that diffs stay readable */
function write(name: string, data: Record<string, unknown>) {
  const block = (v: unknown) =>
    Array.isArray(v) && v.length > 0
      ? `[\n${v.map((x) => JSON.stringify(x)).join(",\n")}\n]`
      : v && typeof v === "object" && !Array.isArray(v)
        ? `{\n${Object.entries(v)
            .map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`)
            .join(",\n")}\n}`
        : JSON.stringify(v);
  const body = Object.entries(data).map(([k, v]) => `${JSON.stringify(k)}: ${block(v)}`);
  writeFileSync(`${out}${name}.json`, `{\n${body.join(",\n")}\n}\n`);
}

test("writes the iOS core's golden figures", { timeout: 600_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 9, 12) });
  mkdirSync(out, { recursive: true });
  for (const name of ["solo", "household", "starter"])
    write(
      name,
      golden(await imported(JSON.parse(readFileSync(`${root}samples/${name}.json`, "utf8"))))
    );
  write("edge", golden(await edge()));
  write("made", { cases: await made() });
  const anon = `${root}anon-budget.json`;
  if (existsSync(anon))
    write("anon", golden(await imported(JSON.parse(readFileSync(anon, "utf8")))));
  vi.useRealTimers();
});
