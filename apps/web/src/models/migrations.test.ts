import { derivedId } from "@peanuts/sync";
import { addMonths, format, parseISO, startOfMonth } from "date-fns";
import { describe, expect, it } from "vitest";
import { INFLOW_ID } from "./Budget";
import { CURRENT_VERSION, migrateLedger } from "./migrations";
import { ledgerFromFile } from "./testLedger";

describe("migrateLedger v3 (recurring watermark)", () => {
  it("seeds last_generated_date from the latest matching transaction", () => {
    const data = {
      version: 2,
      transactions: [
        { id: "t1", recurring_template_id: "r1", date: "2024-01-15" },
        { id: "t2", recurring_template_id: "r1", date: "2024-03-15" },
        { id: "t3", recurring_template_id: "r1", date: "2024-02-15" },
        { id: "t4", recurring_template_id: "r2", date: "2024-05-01" },
        { id: "t5", recurring_template_id: null, date: "2024-06-01" },
      ],
      recurring_templates: [
        { id: "r1", next_scheduled_date: "2024-04-15", start_date: "2024-01-15" },
        { id: "r2", next_scheduled_date: "2024-06-01", start_date: "2024-05-01" },
        { id: "r3", next_scheduled_date: "2024-07-01", start_date: "2024-07-01" },
      ],
    };

    migrateLedger(data);

    const [r1, r2, r3] = data.recurring_templates as any[];
    expect(r1.last_generated_date).toBe("2024-03-15"); // latest of r1's txns
    expect(r2.last_generated_date).toBe("2024-05-01");
    expect(r3.last_generated_date).toBeNull(); // no generated transactions yet

    // Old field removed.
    expect("next_scheduled_date" in r1).toBe(false);
    expect("next_scheduled_date" in r3).toBe(false);

    expect(data.version).toBe(CURRENT_VERSION);
  });

  it("handles a ledger with no recurring templates", () => {
    const data = { version: 2, transactions: [], recurring_templates: [] };
    expect(() => migrateLedger(data)).not.toThrow();
    expect(data.version).toBe(CURRENT_VERSION);
  });
});

describe("migrateLedger v4 (moves)", () => {
  it("turns assignments into moves from To be budgeted, made at the start of their month", () => {
    const data: any = {
      version: 3,
      budgets: [
        { id: "tbb", is_to_be_budgeted: true },
        { id: "food", is_to_be_budgeted: false },
      ],
      assignments: [
        { id: "a1", date: "2024-01-01", budget_id: "food", amount: 5000 },
        { id: "a2", date: "2024-02-01", budget_id: "food", amount: -2000 },
        { id: "a3", date: "2024-03-01", budget_id: "food", amount: 0 },
        // The other side of a move to Inflow, already in food's assignment
        { id: "a4", date: "2024-03-01", budget_id: "tbb", amount: 2000 },
      ],
    };

    migrateLedger(data);

    expect(data.moves).toEqual([
      {
        id: "a1",
        from_budget_id: "tbb",
        to_budget_id: "food",
        amount: 5000,
        month: "2024-01-01",
        created_at: new Date(2024, 0, 1).toISOString(),
        note: "",
      },
      {
        id: "a2",
        from_budget_id: "food",
        to_budget_id: "tbb",
        amount: 2000,
        month: "2024-02-01",
        created_at: new Date(2024, 1, 1).toISOString(),
        note: "",
      },
    ]);
    expect("assignments" in data).toBe(false);
  });

  it("adds To be budgeted to a ledger without one", () => {
    const data: any = {
      version: 3,
      budgets: [{ id: "food" }],
      assignments: [{ id: "a1", date: "2024-01-01", budget_id: "food", amount: 5000 }],
    };

    migrateLedger(data);

    const inflow = data.budgets.find((b: any) => b.is_to_be_budgeted);
    expect(inflow).toBeDefined();
    expect(data.moves[0].from_budget_id).toBe(inflow.id);
  });
});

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

describe("migrateLedger v4 on whole ledgers", () => {
  // Figures as assignments gave them, computed from the file: everything that depends on
  // assignments must come out the same from moves. Assignments to To be budgeted itself are
  // left out (see the migration).
  it.each(Object.entries(ledgerFiles))(
    "keeps every envelope's assigned, activity and available, and To be budgeted: %s",
    async (_, json) => {
      const raw = JSON.parse(json);
      const { ledger } = await ledgerFromFile(raw);
      const inflow = ledger.getInflowBudget()!;
      const inflowId = raw.budgets.find((b: any) => b.is_to_be_budgeted)?.id;
      const idOf = (old: string) => (old === inflowId ? INFLOW_ID : derivedId("b", `file|${old}`));
      const monthOf = (date: Date) => format(date, "yyyy-MM");

      // Per budget and month
      const assigned = new Map<string, number>();
      const activity = new Map<string, number>();
      const add = (map: Map<string, number>, key: string, amount: number) =>
        map.set(key, (map.get(key) ?? 0) + amount);
      for (const a of raw.assignments) {
        if (idOf(a.budget_id) !== inflow.id)
          add(assigned, `${idOf(a.budget_id)} ${a.date.slice(0, 7)}`, a.amount);
      }
      for (const e of ledger.budgetEffects())
        add(activity, `${e.budget.id} ${monthOf(e.date)}`, e.amount);
      const totalAssigned = [...assigned.values()].reduce((sum, amount) => sum + amount, 0);

      const mismatches: string[] = [];
      const check = (what: string, expected: number, actual: number) => {
        if (expected !== actual) mismatches.push(`${what}: ${expected} became ${actual}`);
      };

      const assignedThrough = new Map<string, number>();
      const activityThrough = new Map<string, number>();
      let handedOutThrough = 0;
      const dates = [
        ...raw.assignments.map((a: { date: string }) => a.date),
        ...raw.transactions.map((t: { date: string }) => t.date),
      ].sort();
      const first = startOfMonth(parseISO(dates[0]));
      const last = addMonths(parseISO(dates.at(-1)), 1);
      for (let date = first; date <= last; date = addMonths(date, 1)) {
        const month = monthOf(date);
        const values = ledger.getAllBudgetValuesForMonth(date);
        let handedOut = 0;
        for (const budget of ledger._budgets) {
          const key = `${budget.id} ${month}`;
          handedOut += assigned.get(key) ?? 0;
          add(assignedThrough, budget.id, assigned.get(key) ?? 0);
          add(activityThrough, budget.id, activity.get(key) ?? 0);
        }
        handedOutThrough += handedOut;

        for (const budget of ledger._budgets) {
          const v = values.get(budget.id)!;
          const key = `${budget.id} ${month}`;
          const name = `${month} ${budget.isToBeBudgeted ? "To be budgeted" : budget.id}`;
          check(`${name} assigned`, assigned.get(key) ?? 0, v.assigned);
          check(`${name} activity`, activity.get(key) ?? 0, v.activity);
          check(
            `${name} available`,
            (budget.isToBeBudgeted ? -handedOutThrough : assignedThrough.get(budget.id)!) +
              activityThrough.get(budget.id)!,
            v.available
          );
        }
        // With To be budgeted's available, these make up "Available to budget"
        check(`${month} assigned`, handedOut, ledger.assignedForMonth(date));
        check(
          `${month} assigned after`,
          totalAssigned - handedOutThrough,
          ledger.assignedAfterMonth(date)
        );
      }

      expect(mismatches).toEqual([]);
    },
    120_000
  );
});
