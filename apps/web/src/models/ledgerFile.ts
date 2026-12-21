import { between, derivedId } from "@peanuts/sync";
import { parseISO } from "date-fns";
import { Account } from "./Account";
import { Budget, BudgetCategory, INFLOW_ID } from "./Budget";
import {
  type Fields,
  flag,
  integer,
  oneOf,
  plainDate,
  sameValue,
  text,
  textOrNull,
  texts,
  toPlainDate,
} from "./fields";
import { Goal } from "./Goal";
import type { Ledger } from "./Ledger";
import { Move } from "./Move";
import { CURRENT_VERSION, migrateLedger } from "./migrations";
import { Payee } from "./Payee";
import { RecurringTemplate } from "./RecurringTemplate";
import { ruleFromRRule, toRRule } from "./repeats";
import { Transaction } from "./Transaction";
import { Transfer } from "./Transfer";

const STATUSES = ["open", "cleared"] as const;

/**
 * A ledger file's records as cells, by record ID (docs/sync.md §9.4): derived IDs, only
 * non-default fields, `created` last. The file is migrated first.
 */
export function ledgerFileRecords(file: unknown, now: number): Map<string, Fields> {
  const data = migrateLedger(structuredClone(file));
  const records = new Map<string, Fields>();
  const ids = new Map<string, string>();
  const list = (key: string): any[] => (Array.isArray(data[key]) ? data[key] : []);
  const fileId = (prefix: string, old: unknown) => {
    const id = derivedId(prefix, `file|${old}`);
    ids.set(`${prefix}|${old}`, id);
    return id;
  };
  /** A link to a record of the file; null if the file has none */
  const ref = (prefix: string, old: unknown) => ids.get(`${prefix}|${old}`) ?? null;
  const put = (id: string, fields: Fields, defaults: Fields, created = now) => {
    const cells: Fields = {};
    for (const [field, value] of Object.entries(fields))
      if (!sameValue(value, defaults[field])) cells[field] = value;
    cells.created = created;
    records.set(id, cells);
  };
  const orders = () => {
    let last: string | null = null;
    return () => {
      last = between(last, null);
      return last;
    };
  };

  put("ledger", { name: text(data.name) }, { name: "" });

  const accountOrder = orders();
  for (const a of list("accounts"))
    put(
      fileId("a", a.id),
      {
        name: text(a.name),
        type: oneOf(a.type, ["budget", "tracking"], "budget"),
        archived: flag(a.archived),
        order: accountOrder(),
      },
      Account.defaults
    );

  const groupOrder = orders();
  for (const g of list("budget_categories"))
    put(fileId("g", g.id), { name: text(g.name), order: groupOrder() }, BudgetCategory.defaults);

  const inflow = list("budgets").find((b) => b.is_to_be_budgeted);
  if (inflow) ids.set(`b|${inflow.id}`, INFLOW_ID);
  for (const b of list("budgets")) if (b !== inflow) fileId("b", b.id);
  const envelopeOrder = orders();
  for (const b of list("budgets")) {
    const id = b === inflow ? INFLOW_ID : (ref("b", b.id) as string);
    put(
      id,
      {
        name: text(b.name),
        group: b === inflow ? null : ref("g", b.budget_category_id),
        order: b === inflow ? null : envelopeOrder(),
        note: text(b.note),
        archived: flag(b.is_archived),
        favorite: flag(b.is_favorited),
      },
      Budget.defaults
    );
  }

  for (const p of list("payees"))
    put(
      fileId("p", p.id),
      { name: text(p.name), importNames: texts(p.import_names) },
      Payee.defaults
    );

  for (const r of list("recurring_templates")) {
    const start = plainDate(r.start_date);
    put(
      fileId("r", r.id),
      {
        rule:
          start && typeof r.rrule_string === "string"
            ? ruleFromRRule(
                r.rrule_string,
                start,
                plainDate(r.end_date),
                plainDate(r.last_generated_date)
              )
            : null,
        account: ref("a", r.account_id),
        payee: ref("p", r.payee_id),
        envelope: ref("b", r.budget_id),
        amount: integer(r.amount),
        note: text(r.note),
      },
      RecurringTemplate.defaults
    );
  }

  const postings = new Map(list("transaction_postings").map((p) => [p.id, p]));
  for (const t of list("transactions")) {
    const date = plainDate(t.date);
    const template = ref("r", t.recurring_template_id);
    put(
      fileId("t", t.id),
      {
        account: ref("a", t.account_id),
        date,
        payee: ref("p", t.payee_id),
        postings: (Array.isArray(t.transaction_posting_ids) ? t.transaction_posting_ids : [])
          .map((id: unknown) => postings.get(id))
          .filter(Boolean)
          .map((p: any) => ({
            envelope: ref("b", p.budget_id),
            amount: integer(p.amount),
            note: text(p.note),
          })),
        status: oneOf(t.status, STATUSES, "open"),
        template,
        occurrence: template ? date : null,
        importId: textOrNull(t.import_id),
        importPayee: textOrNull(t.import_payee),
      },
      Transaction.defaults
    );
  }

  for (const x of list("transfers"))
    put(
      fileId("x", x.id),
      {
        date: plainDate(x.date),
        from: ref("a", x.from_account_id),
        to: ref("a", x.to_account_id),
        amount: integer(x.amount),
        note: text(x.note),
        envelope: ref("b", x.budget_id),
        fromStatus: oneOf(x.from_status, STATUSES, "open"),
        toStatus: oneOf(x.to_status, STATUSES, "open"),
        fromImportId: textOrNull(x.from_import_id),
        toImportId: textOrNull(x.to_import_id),
      },
      Transfer.defaults
    );

  for (const m of list("moves")) {
    const created = typeof m.created_at === "string" ? parseISO(m.created_at).getTime() : now;
    put(
      fileId("m", m.id),
      {
        from: ref("b", m.from_budget_id),
        to: ref("b", m.to_budget_id),
        amount: integer(m.amount),
        month: plainDate(m.month)?.slice(0, 7) ?? null,
        note: text(m.note),
      },
      Move.defaults,
      Number.isSafeInteger(created) ? created : now
    );
  }

  for (const g of list("goals")) {
    const created = plainDate(g.created_at);
    put(
      fileId("o", g.id),
      {
        envelope: ref("b", g.budget_id),
        type: oneOf(g.type, ["available", "monthly_assignment"], "available"),
        target: integer(g.target_amount),
        archived: flag(g.is_archived),
      },
      Goal.defaults,
      created ? parseISO(created).getTime() : now
    );
  }

  return records;
}

const dateOrNull = (date: Date | null) => (date ? toPlainDate(date) : null);

const byId = <T extends { id: string }>(list: T[]) =>
  [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * The ledger file of a ledger's live records, as the app shows them: accounts, groups and
 * envelopes in shown order, the rest by ID
 */
export function exportLedgerFile(ledger: Ledger) {
  const id = (model: { id: string } | null) => model?.id ?? null;
  const transactions = byId(ledger.transactions);
  const lastGenerated = new Map<string, string>();
  for (const t of transactions) {
    if (!t.recurringTemplateId || !t.occurrence) continue;
    const last = lastGenerated.get(t.recurringTemplateId);
    if (!last || t.occurrence > last) lastGenerated.set(t.recurringTemplateId, t.occurrence);
  }
  return {
    version: CURRENT_VERSION,
    name: ledger.name,
    accounts: ledger.accounts.map((a: Account) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      archived: a.archived,
    })),
    budget_categories: ledger.budgetCategories.map((c) => ({ id: c.id, name: c.name })),
    budgets: ledger._budgets.map((b: Budget) => ({
      id: b.id,
      name: b.name,
      budget_category_id: id(b.budgetCategory),
      is_to_be_budgeted: b.isToBeBudgeted,
      is_archived: b.isArchived,
      is_favorited: b.isFavorited,
      note: b.note,
    })),
    payees: byId(ledger.payees).map((p) => ({
      id: p.id,
      name: p.name,
      import_names: [...p.importNames],
    })),
    transactions: transactions.map((t) => ({
      id: t.id,
      account_id: id(t.account),
      payee_id: id(t.payee),
      transaction_posting_ids: t.postings.map((_, i) => `${t.id}-${i}`),
      status: t.status,
      date: dateOrNull(t.date),
      recurring_template_id: t.recurringTemplateId,
      import_id: t.importId,
      import_payee: t.importPayee,
    })),
    transaction_postings: transactions.flatMap((t) =>
      t.postings.map((p, i) => ({
        id: `${t.id}-${i}`,
        budget_id: id(p.budget),
        amount: p.amount,
        note: p.note,
      }))
    ),
    recurring_templates: byId(ledger.recurringTemplates)
      .filter((r) => r.rule)
      .map((r) => ({
        id: r.id,
        rrule_string: toRRule(r.rule!),
        last_generated_date: lastGenerated.get(r.id) ?? null,
        start_date: r.rule!.start,
        end_date: r.rule!.end,
        account_id: id(r.account),
        amount: r.amount,
        budget_id: id(r.budget),
        payee_id: id(r.payee),
        note: r.note,
      })),
    moves: byId(ledger.moves).map((m) => ({
      id: m.id,
      from_budget_id: id(m.from),
      to_budget_id: id(m.to),
      amount: m.amount,
      month: toPlainDate(m.month!),
      created_at: m.createdAt.toISOString(),
      note: m.note,
    })),
    transfers: byId(ledger.transfers).map((x) => ({
      id: x.id,
      from_account_id: id(x.fromAccount),
      to_account_id: id(x.toAccount),
      amount: x.amount,
      from_status: x.fromStatus,
      to_status: x.toStatus,
      date: dateOrNull(x.date),
      note: x.note,
      budget_id: id(x.budget),
      from_import_id: x.fromImportId,
      to_import_id: x.toImportId,
    })),
    goals: byId(ledger.goals).map((g) => ({
      id: g.id,
      type: g.type,
      target_amount: g.targetAmount,
      budget_id: id(g.budget),
      is_archived: g.isArchived,
      created_at: toPlainDate(g.createdAt),
    })),
  };
}
