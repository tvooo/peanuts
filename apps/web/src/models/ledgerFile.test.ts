import { derivedId } from "@peanuts/sync";
import { addMonths, format, startOfMonth } from "date-fns";
import { describe, expect, it } from "vitest";
import { INFLOW_ID } from "./Budget";
import { dateOf, toPlainDate } from "./fields";
import type { Ledger } from "./Ledger";
import { exportLedgerFile, ledgerFileRecords } from "./ledgerFile";
import { migrateLedger } from "./migrations";
import { datesBetween, dayBefore, rruleOf } from "./repeats";
import { ledgerFromFile } from "./testLedger";

// The samples (scripts/sample-ledgers.ts), and the anonymized ledger where it's checked out
const ledgerFiles: Record<string, string> = {
  ...import.meta.glob("../../../../samples/*.json", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob("../../../../anon-budget.json", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};

type Id = (prefix: string, old: string | null | undefined) => string | null;

/** What matters of a ledger, independent of how it's stored */
interface Summary {
  accounts: unknown[];
  groups: unknown[];
  envelopes: Record<string, unknown>;
  /** Envelope IDs by group, in shown order */
  envelopeOrder: Record<string, string[]>;
  payees: Record<string, unknown>;
  transactions: Record<string, unknown>;
  transfers: Record<string, unknown>;
  moves: Record<string, unknown>;
  goals: Record<string, unknown>;
  templates: Record<string, unknown>;
  balances: Record<string, [number, number]>;
  /** Per month: Ready to Assign, and each envelope's assigned, activity and available */
  months: Record<string, { ready: number; envelopes: Record<string, number[]> }>;
}

const today = toPlainDate(new Date());

function groupBy<T>(list: T[], key: (x: T) => string | null, value: (x: T) => string) {
  const groups: Record<string, string[]> = {};
  for (const x of list) {
    const group = key(x) ?? "none";
    groups[group] = [...(groups[group] ?? []), value(x)];
  }
  return groups;
}

/** A ledger file's summary, computed from the file alone as the app computes it */
function summarizeFile(file: any, id: Id, months: string[]): Summary {
  const data = migrateLedger(structuredClone(file));
  const accountType = new Map(data.accounts.map((a: any) => [a.id, a.type ?? "budget"]));
  const inflow = data.budgets.find((b: any) => b.is_to_be_budgeted)?.id;
  const postings = new Map(data.transaction_postings.map((p: any) => [p.id, p]));
  const postingsOf = (t: any) => t.transaction_posting_ids.map((p: string) => postings.get(p));
  const future = (date: string | null) => !date || date > today;
  const byId = (list: any[], prefix: string, fields: (x: any) => unknown) =>
    Object.fromEntries(list.map((x) => [id(prefix, x.id), fields(x)]));

  // Activity per envelope: postings in budget accounts, and transfers across account types
  const effects: [string, string, number][] = [];
  for (const t of data.transactions) {
    if (future(t.date) || accountType.get(t.account_id) === "tracking") continue;
    for (const p of postingsOf(t)) if (p.budget_id) effects.push([t.date, p.budget_id, p.amount]);
  }
  for (const x of data.transfers) {
    const from = accountType.get(x.from_account_id);
    const to = accountType.get(x.to_account_id);
    if (future(x.date) || from === to) continue;
    effects.push([x.date, x.budget_id ?? inflow, to === "budget" ? x.amount : -x.amount]);
  }

  const balances: Record<string, [number, number]> = {};
  for (const a of data.accounts) balances[id("a", a.id)!] = [0, 0];
  const book = (account: string, amount: number, cleared: boolean) => {
    const b = balances[id("a", account)!]!;
    b[0] += amount;
    if (cleared) b[1] += amount;
  };
  for (const t of data.transactions) {
    if (future(t.date)) continue;
    const amount = postingsOf(t).reduce((sum: number, p: any) => sum + p.amount, 0);
    book(t.account_id, amount, t.status === "cleared");
  }
  for (const x of data.transfers) {
    if (future(x.date)) continue;
    book(x.from_account_id, -x.amount, x.from_status === "cleared");
    book(x.to_account_id, x.amount, x.to_status === "cleared");
  }

  const summary: Summary["months"] = {};
  const handedOut = (m: any) =>
    (m.to_budget_id !== inflow ? m.amount : 0) - (m.from_budget_id !== inflow ? m.amount : 0);
  for (const month of months) {
    const envelopes: Record<string, number[]> = {};
    let assignedThrough = 0;
    const through = new Map<string, number>();
    const add = (b: string, amount: number) => through.set(b, (through.get(b) ?? 0) + amount);
    for (const b of data.budgets) envelopes[id("b", b.id)!] = [0, 0, 0];
    for (const [date, budget, amount] of effects) {
      if (date.slice(0, 7) === month) envelopes[id("b", budget)!]![1] += amount;
      if (date.slice(0, 7) <= month) add(budget, amount);
    }
    for (const m of data.moves) {
      if (m.month.slice(0, 7) > month) continue;
      for (const [budget, amount] of [
        [m.to_budget_id, m.amount],
        [m.from_budget_id, -m.amount],
      ]) {
        if (budget === inflow) continue;
        if (m.month.slice(0, 7) === month) envelopes[id("b", budget)!]![0] += amount;
        add(budget, amount);
        assignedThrough += amount;
      }
    }
    for (const b of data.budgets)
      envelopes[id("b", b.id)!]![2] =
        b.id === inflow ? (through.get(b.id) ?? 0) - assignedThrough : (through.get(b.id) ?? 0);
    const inflowAfter = effects
      .filter(([date, budget]) => budget === inflow && date.slice(0, 7) > month)
      .reduce((sum, [, , amount]) => sum + amount, 0);
    const assignedAfter = data.moves
      .filter((m: any) => m.month.slice(0, 7) > month)
      .reduce((sum: number, m: any) => sum + handedOut(m), 0);
    const ready = envelopes[id("b", inflow)!]![2]! - Math.max(0, -(inflowAfter - assignedAfter));
    summary[month] = { ready, envelopes };
  }

  return {
    accounts: data.accounts.map((a: any) => [id("a", a.id), a.name, a.type, !!a.archived]),
    groups: data.budget_categories.map((g: any) => [id("g", g.id), g.name]),
    envelopes: byId(data.budgets, "b", (b) => [
      b.name,
      id("g", b.budget_category_id),
      !!b.is_archived,
      !!b.is_favorited,
      b.note ?? "",
    ]),
    envelopeOrder: groupBy(
      data.budgets.filter((b: any) => b.id !== inflow),
      (b: any) => id("g", b.budget_category_id),
      (b: any) => id("b", b.id)!
    ),
    payees: byId(data.payees, "p", (p) => [p.name, p.import_names ?? []]),
    transactions: byId(data.transactions, "t", (t) => [
      id("a", t.account_id),
      t.date,
      id("p", t.payee_id),
      postingsOf(t).map((p: any) => [id("b", p.budget_id), p.amount, p.note]),
      t.status,
      id("r", t.recurring_template_id),
      t.import_id ?? null,
      t.import_payee ?? null,
    ]),
    transfers: byId(data.transfers, "x", (x) => [
      x.date,
      id("a", x.from_account_id),
      id("a", x.to_account_id),
      x.amount,
      x.note,
      id("b", x.budget_id),
      x.from_status,
      x.to_status,
      x.from_import_id ?? null,
      x.to_import_id ?? null,
    ]),
    moves: byId(data.moves, "m", (m) => [
      id("b", m.from_budget_id),
      id("b", m.to_budget_id),
      m.amount,
      m.month.slice(0, 7),
      m.note,
      m.created_at,
    ]),
    goals: byId(data.goals, "o", (g) => [
      id("b", g.budget_id),
      g.type,
      g.target_amount,
      !!g.is_archived,
      g.created_at,
    ]),
    templates: byId(data.recurring_templates, "r", (r) => {
      const old = rruleOf(r.rrule_string, r.start_date);
      const from = r.last_generated_date ?? dayBefore(r.start_date);
      const next: string[] = [];
      for (let d = dateOf(from); next.length < 5; ) {
        const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
        const after = old.after(utc, false);
        if (!after) break;
        next.push(after.toISOString().slice(0, 10));
        d = dateOf(next.at(-1)!);
      }
      return [
        id("a", r.account_id),
        id("p", r.payee_id),
        id("b", r.budget_id),
        r.amount,
        r.note,
        next,
      ];
    }),
    balances,
    months: summary,
  };
}

/** The same from a ledger's records */
function summarizeLedger(ledger: Ledger, months: string[]): Summary {
  const ref = (x: { id: string } | null) => x?.id ?? null;
  const date = (d: Date | null) => d && toPlainDate(d);
  const byId = <T extends { id: string }>(list: T[], fields: (x: T) => unknown) =>
    Object.fromEntries(list.map((x) => [x.id, fields(x)]));
  const balances: Record<string, [number, number]> = {};
  for (const a of ledger.accounts) balances[a.id] = [a.balance, a.clearedBalance];
  const summary: Summary["months"] = {};
  for (const month of months) {
    const first = dateOf(`${month}-01`);
    const values = ledger.getAllBudgetValuesForMonth(first);
    summary[month] = {
      ready: ledger.availableToBudget(first),
      envelopes: Object.fromEntries(
        [...values].map(([b, v]) => [b, [v.assigned, v.activity, v.available]])
      ),
    };
  }
  return {
    accounts: ledger.accounts.map((a) => [a.id, a.name, a.type, a.archived]),
    groups: ledger.budgetCategories.map((g) => [g.id, g.name]),
    envelopes: byId(ledger._budgets, (b) => [
      b.name,
      ref(b.budgetCategory),
      b.isArchived,
      b.isFavorited,
      b.note,
    ]),
    envelopeOrder: groupBy(
      ledger.budgets,
      (b) => ref(b.budgetCategory),
      (b) => b.id
    ),
    payees: byId(ledger.payees, (p) => [p.name, p.importNames]),
    transactions: byId(ledger.transactions, (t) => [
      ref(t.account),
      date(t.date),
      ref(t.payee),
      t.postings.map((p) => [ref(p.budget), p.amount, p.note]),
      t.status,
      t.recurringTemplateId,
      t.importId,
      t.importPayee,
    ]),
    transfers: byId(ledger.transfers, (x) => [
      date(x.date),
      ref(x.fromAccount),
      ref(x.toAccount),
      x.amount,
      x.note,
      ref(x.budget),
      x.fromStatus,
      x.toStatus,
      x.fromImportId,
      x.toImportId,
    ]),
    moves: byId(ledger.moves, (m) => [
      ref(m.from),
      ref(m.to),
      m.amount,
      format(m.month!, "yyyy-MM"),
      m.note,
      m.createdAt.toISOString(),
    ]),
    goals: byId(ledger.goals, (g) => [
      ref(g.budget),
      g.type,
      g.targetAmount,
      g.isArchived,
      toPlainDate(g.createdAt),
    ]),
    templates: byId(ledger.recurringTemplates, (r) => [
      ref(r.account),
      ref(r.payee),
      ref(r.budget),
      r.amount,
      r.note,
      datesBetween(r.rule!, dayBefore(r.rule!.start), "2100-01-01").slice(0, 5),
    ]),
    balances,
    months: summary,
  };
}

/** Months from the first date in a file to a year after the last */
function monthsOf(file: any): string[] {
  const dates = [
    ...(file.transactions ?? []).map((t: any) => t.date),
    ...(file.assignments ?? []).map((a: any) => a.date),
    ...(file.moves ?? []).map((m: any) => m.month),
  ]
    .filter(Boolean)
    .sort();
  const months: string[] = [];
  const last = addMonths(dateOf(dates.at(-1).slice(0, 10)), 12);
  for (let d = startOfMonth(dateOf(dates[0].slice(0, 10))); d <= last; d = addMonths(d, 1))
    months.push(format(d, "yyyy-MM"));
  return months;
}

/** IDs as importing derives them */
const imported: Id = (prefix, old) => {
  if (old === null || old === undefined) return null;
  return derivedId(prefix, `file|${old}`);
};

describe("ledger files", () => {
  it.each(Object.entries(ledgerFiles))(
    "come back the same after import and export: %s",
    async (_, json) => {
      const file = JSON.parse(json);
      const months = monthsOf(file);
      const inflow = migrateLedger(structuredClone(file)).budgets.find(
        (b: any) => b.is_to_be_budgeted
      )?.id;
      const id: Id = (prefix, old) =>
        prefix === "b" && old === inflow ? INFLOW_ID : imported(prefix, old);
      const expected = summarizeFile(file, id, months);

      const { ledger } = await ledgerFromFile(file);
      expect(summarizeLedger(ledger, months)).toEqual(expected);

      const exported = exportLedgerFile(ledger);
      const same: Id = (_, x) => x ?? null;
      expect(summarizeFile(exported, same, months)).toEqual(expected);
      expect(exported.name).toBe(file.name ?? "");
    },
    120_000
  );

  it("write only non-default fields, with created last", () => {
    const records = ledgerFileRecords(
      {
        version: 4,
        name: "Home",
        accounts: [{ id: "acc", name: "Giro", type: "budget", archived: false }],
        budgets: [{ id: "tbb", name: "To Be Budgeted", is_to_be_budgeted: true }],
        moves: [
          {
            id: "m1",
            from_budget_id: "tbb",
            to_budget_id: "gone",
            amount: 500,
            month: "2026-12-01",
            created_at: "2026-12-03T10:00:00.000Z",
            note: "",
          },
        ],
      },
      1
    );
    expect(records.get("ledger")).toEqual({ name: "Home", created: 1 });
    expect(Object.entries(records.get(derivedId("a", "file|acc"))!)).toEqual([
      ["name", "Giro"],
      ["order", "a0"],
      ["created", 1],
    ]);
    expect(records.get(INFLOW_ID)).toEqual({ name: "To Be Budgeted", created: 1 });
    expect(records.get(derivedId("m", "file|m1"))).toEqual({
      from: INFLOW_ID,
      amount: 500,
      month: "2026-12",
      created: Date.UTC(2026, 11, 3, 10),
    });
  });
});
