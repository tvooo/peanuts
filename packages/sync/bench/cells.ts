import { derivedId } from "../src/index";

type Row = Record<string, unknown>;

/** A ledger file's records as writes, with roughly the fields of docs/sync.md §9.2, so that cell counts and sizes are realistic. */
export function ledgerWrites(file: Record<string, Row[]>) {
  const prefixes: Record<string, string> = {
    accounts: "a",
    budget_categories: "g",
    budgets: "b",
    payees: "p",
    transactions: "t",
    transfers: "x",
    moves: "m",
    assignments: "m",
    recurring_templates: "r",
    goals: "o",
  };
  const postings = new Map<unknown, Row[]>();
  for (const p of file.transaction_postings ?? [])
    postings.set(p.transaction_id, [...(postings.get(p.transaction_id) ?? []), p]);

  const writes: { record: string; field: string; value: unknown }[] = [];
  for (const [table, prefix] of Object.entries(prefixes)) {
    for (const row of file[table] ?? []) {
      const record = derivedId(prefix, `file|${row.id}`);
      const fields: Row = { created: 1765000000000 };
      for (const [name, value] of Object.entries(row)) {
        if (name === "id" || value === null || value === "" || value === false) continue;
        fields[name.replace(/_id$/, "")] = value;
      }
      if (table === "transactions")
        fields.postings = (postings.get(row.id) ?? []).map((p) => ({
          envelope: p.budget_id ?? null,
          amount: p.amount,
          note: p.note ?? "",
        }));
      for (const [field, value] of Object.entries(fields))
        writes.push({ record, field: field.replace(/[^A-Za-z0-9_]/g, "_"), value });
    }
  }
  return writes;
}
