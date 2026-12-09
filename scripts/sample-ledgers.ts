/**
 * Writes made-up sample ledgers to samples/, in file format v3 (assignments, before moves),
 * so opening them also runs the migrations. Deterministic: the same files on every run.
 *
 *   npx tsx scripts/sample-ledgers.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  addDays,
  addMonths,
  addYears,
  endOfMonth,
  format,
  getDay,
  getDaysInMonth,
  isAfter,
  isBefore,
  subDays,
} from "date-fns";

/** The day the samples were made: later dates are scheduled, the last week is uncleared */
const TODAY = new Date(2026, 11, 9);

type Ref = { id: string };
/** Envelope (null: uncategorized), amount in euros (negative: spending), note */
type Posting = [envelope: Ref | null, euros: number, note?: string];

const day = (date: Date) => format(date, "yyyy-MM-dd");
const cents = (euros: number) => Math.round(euros * 100);
const status = (date: Date) => (isBefore(date, subDays(TODAY, 7)) ? "cleared" : "open");

function* months(from: Date, through: Date) {
  for (let month = from; !isAfter(month, through); month = addMonths(month, 1)) yield month;
}

/** `first`, then `next` of each date, until the first date after today */
function schedule(first: Date, next: (date: Date) => Date): Date[] {
  const dates = [first];
  while (!isAfter(dates.at(-1)!, TODAY)) dates.push(next(dates.at(-1)!));
  return dates;
}

const monthDay = (dayOfMonth: number) => (date: Date) => {
  const month = addMonths(new Date(date.getFullYear(), date.getMonth(), 1), 1);
  return dayOfMonth === -1
    ? endOfMonth(month)
    : new Date(month.getFullYear(), month.getMonth(), dayOfMonth);
};

/** Days of `month` that fall on `weekday` (0 is Sunday) */
const weekdays = (month: Date, weekday: number) =>
  Array.from({ length: getDaysInMonth(month) }, (_, i) => addDays(month, i)).filter(
    (date) => getDay(date) === weekday
  );

class Sample {
  readonly data = {
    version: 3,
    name: "",
    accounts: [] as object[],
    budget_categories: [] as object[],
    budgets: [] as object[],
    payees: [] as object[],
    transactions: [] as object[],
    transaction_postings: [] as object[],
    recurring_templates: [] as object[],
    assignments: [] as object[],
    transfers: [] as object[],
    goals: [] as object[],
  };
  readonly inflow: Ref;
  private count = 0;
  private seed: number;
  private payeeIds = new Map<string, Ref>();
  /** Per envelope and month: one assignment each, as the file format has it */
  private assigned = new Map<string, { budget: Ref; month: Date; amount: number }>();

  constructor(name: string, seed: number) {
    this.data.name = name;
    this.seed = seed;
    this.inflow = this.envelope("To Be Budgeted", null);
    Object.assign(this.data.budgets[0], { is_to_be_budgeted: true });
  }

  /** Deterministic, in [0, 1) (mulberry32) */
  random() {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  chance(probability: number) {
    return this.random() < probability;
  }

  between(min: number, max: number) {
    return Math.round((min + this.random() * (max - min)) * 100) / 100;
  }

  pick<T>(items: T[]): T {
    return items[Math.floor(this.random() * items.length)]!;
  }

  private add(collection: keyof Sample["data"], prefix: string, fields: object): Ref {
    const record = { id: `${prefix}${++this.count}`, ...fields };
    (this.data[collection] as object[]).push(record);
    return record;
  }

  account(name: string, type: "budget" | "tracking" = "budget", archived = false) {
    return this.add("accounts", "acc", { name, type, archived });
  }

  group(name: string) {
    return this.add("budget_categories", "grp", { name });
  }

  envelope(
    name: string,
    group: Ref | null,
    { archived = false, favorite = false, note = "" } = {}
  ) {
    return this.add("budgets", "env", {
      name,
      budget_category_id: group?.id ?? null,
      is_to_be_budgeted: false,
      is_archived: archived,
      is_favorited: favorite,
      note,
    });
  }

  payee(name: string, importNames: string[] = []) {
    let payee = this.payeeIds.get(name);
    if (!payee) {
      payee = this.add("payees", "pay", { name, import_names: importNames });
      this.payeeIds.set(name, payee);
    }
    return payee;
  }

  /** Skips dates after today unless `scheduled` */
  transaction(
    date: Date,
    account: Ref,
    payee: string | null,
    postings: Posting[],
    { template = null as Ref | null, scheduled = false } = {}
  ) {
    if (isAfter(date, TODAY) && !scheduled) return;
    const ids = postings.map(
      ([envelope, euros, note = ""]) =>
        this.add("transaction_postings", "pst", {
          budget_id: envelope?.id ?? null,
          amount: cents(euros),
          note,
        }).id
    );
    this.add("transactions", "txn", {
      account_id: account.id,
      payee_id: payee ? this.payee(payee).id : null,
      transaction_posting_ids: ids,
      status: status(date),
      date: day(date),
      recurring_template_id: template?.id ?? null,
      import_id: null,
      import_payee: null,
    });
  }

  transfer(date: Date, from: Ref, to: Ref, euros: number, envelope: Ref | null = null, note = "") {
    if (isAfter(date, TODAY)) return;
    this.add("transfers", "trf", {
      from_account_id: from.id,
      to_account_id: to.id,
      amount: cents(euros),
      from_status: status(date),
      to_status: status(date),
      date: day(date),
      note,
      budget_id: envelope?.id ?? null,
      from_import_id: null,
      to_import_id: null,
    });
  }

  /** Adds to what `envelope` has assigned in `month` */
  assign(month: Date, envelope: Ref, euros: number) {
    const key = `${envelope.id} ${day(month)}`;
    const entry = this.assigned.get(key) ?? { budget: envelope, month, amount: 0 };
    entry.amount += cents(euros);
    this.assigned.set(key, entry);
  }

  /** A template and its transactions on `dates`, the last of which is after today */
  recurring(
    rrule: string,
    dates: Date[],
    account: Ref,
    payee: string,
    envelope: Ref,
    euros: number,
    note = ""
  ) {
    const template = this.add("recurring_templates", "rec", {
      rrule_string: rrule,
      last_generated_date: day(dates.at(-1)!),
      start_date: day(dates[0]!),
      end_date: null,
      account_id: account.id,
      amount: cents(euros),
      budget_id: envelope.id,
      payee_id: this.payee(payee).id,
      note,
    });
    for (const date of dates) {
      this.transaction(date, account, payee, [[envelope, euros, note]], {
        template,
        scheduled: true,
      });
    }
  }

  goal(
    envelope: Ref,
    type: "available" | "monthly_assignment",
    euros: number,
    created: Date,
    archived = false
  ) {
    this.add("goals", "gol", {
      type,
      target_amount: cents(euros),
      budget_id: envelope.id,
      is_archived: archived,
      created_at: day(created),
    });
  }

  /** Pays each month's card spending off from `from` on the 2nd of the next month */
  payOffCard(card: Ref, from: Ref) {
    const postings = new Map(this.data.transaction_postings.map((p: any) => [p.id, p.amount]));
    const spent = new Map<string, number>();
    for (const t of this.data.transactions as any[]) {
      if (t.account_id !== card.id) continue;
      const month = t.date.slice(0, 7);
      const amount = t.transaction_posting_ids.reduce(
        (sum: number, id: string) => sum + postings.get(id)!,
        0
      );
      spent.set(month, (spent.get(month) ?? 0) + amount);
    }
    for (const [month, amount] of spent) {
      if (amount >= 0) continue;
      const [y, m] = month.split("-").map(Number);
      this.transfer(new Date(y!, m!, 2), from, card, -amount / 100, null, "Card statement");
    }
  }

  /** Gives `account`'s transactions from `from` on the IDs and raw names a statement import sets */
  imported(account: Ref, from: Date) {
    const postings = new Map(this.data.transaction_postings.map((p: any) => [p.id, p.amount]));
    const payees = new Map(this.data.payees.map((p: any) => [p.id, p]));
    const seen = new Map<string, number>();
    for (const t of this.data.transactions as any[]) {
      if (t.account_id !== account.id || t.date < day(from) || t.date > day(TODAY)) continue;
      const amount = t.transaction_posting_ids.reduce(
        (sum: number, id: string) => sum + postings.get(id)!,
        0
      );
      const key = `${t.date}|${amount}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      const payee: any = t.payee_id ? payees.get(t.payee_id) : null;
      t.import_id = `${key}|${seen.get(key)}`;
      t.import_payee = payee?.import_names[0] ?? payee?.name.toUpperCase() ?? null;
    }
  }

  json() {
    for (const { budget, month, amount } of this.assigned.values()) {
      if (amount !== 0)
        this.add("assignments", "asg", { date: day(month), budget_id: budget.id, amount });
    }
    this.assigned.clear();
    return `${JSON.stringify(this.data, null, 2)}\n`;
  }
}

/** One person, three years: card paid off monthly, savings and an ETF tracked */
function solo() {
  const s = new Sample("Sam's budget", 1);
  const checking = s.account("Checking");
  const card = s.account("Credit card");
  const savings = s.account("Savings", "tracking");
  const depot = s.account("ETF depot", "tracking");

  const fixed = s.group("Fixed costs");
  const rent = s.envelope("Rent", fixed);
  const utilities = s.envelope("Utilities", fixed);
  const phone = s.envelope("Internet & phone", fixed);
  const insurance = s.envelope("Insurance", fixed, { note: "Liability, paid in January" });
  const everyday = s.group("Everyday");
  const groceries = s.envelope("Groceries", everyday, { favorite: true });
  const eatingOut = s.envelope("Eating out", everyday, { favorite: true });
  const transport = s.envelope("Transport", everyday);
  const household = s.envelope("Household", everyday);
  const health = s.envelope("Health", everyday);
  const fun = s.group("Fun");
  const hobbies = s.envelope("Hobbies", fun);
  const subscriptions = s.envelope("Subscriptions", fun);
  const travel = s.envelope("Travel", fun, { note: "Two trips a year" });
  const saving = s.group("Saving");
  const emergency = s.envelope("Emergency fund", saving);
  const laptop = s.envelope("New laptop", saving);
  const gifts = s.envelope("Gifts", saving);
  const longTerm = s.envelope("Long-term savings", saving, {
    note: "What's left each month, moved to Savings and the ETF plan",
  });
  const misc = s.envelope("Miscellaneous", null);
  const bike = s.envelope("Old bike", null, { archived: true });

  s.payee("REWE", ["REWE Markt GmbH"]);
  s.payee("Acme GmbH", ["ACME GMBH GEHALT"]);
  s.payee("Hausverwaltung Berger", ["HV BERGER MIETE"]);

  const start = new Date(2024, 0, 1);
  s.transaction(start, checking, null, [[s.inflow, 2600, "Starting balance"]]);
  s.transaction(start, savings, null, [[null, 8000, "Starting balance"]]);
  s.transaction(start, depot, null, [[null, 5000, "Starting balance"]]);

  s.recurring(
    "FREQ=MONTHLY;BYMONTHDAY=1",
    schedule(start, monthDay(1)),
    checking,
    "Hausverwaltung Berger",
    rent,
    -950
  );
  s.recurring(
    "FREQ=MONTHLY;BYMONTHDAY=-1",
    schedule(new Date(2025, 0, 31), monthDay(-1)),
    checking,
    "Acme GmbH",
    s.inflow,
    3100,
    "Salary"
  );
  s.recurring(
    "FREQ=MONTHLY;BYMONTHDAY=21",
    schedule(new Date(2024, 0, 21), monthDay(21)),
    card,
    "Netflix",
    subscriptions,
    -13.99
  );
  s.recurring(
    "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=3",
    schedule(new Date(2024, 0, 3), (d) => addYears(d, 1)),
    checking,
    "HUK-Coburg",
    insurance,
    -384
  );

  for (const month of months(start, new Date(2026, 11, 1))) {
    const y = month.getFullYear();
    const m = month.getMonth();
    const on = (d: number) => new Date(y, m, Math.min(d, getDaysInMonth(month)));
    const ticket = y === 2024 ? 49 : 58;

    const plan: [Ref, number][] = [
      [rent, 950],
      [utilities, 90],
      [phone, 55],
      [insurance, 32],
      [groceries, 265],
      [eatingOut, 140],
      [transport, ticket + 15],
      [household, 12],
      [health, 15],
      [hobbies, 80],
      [subscriptions, 26],
      [travel, 90],
      [emergency, 200],
      [laptop, 60],
      [gifts, 25],
      [misc, 30],
    ];
    if (y === 2024) plan.push([bike, 30]);
    for (const [envelope, euros] of plan) s.assign(month, envelope, euros);
    // Each month is funded by the last one's salary (and December's bonus); the first by the
    // starting balance, keeping a little to assign later
    const last = addMonths(month, -1);
    const income =
      month === start
        ? 2400
        : (last.getFullYear() === 2024 ? 2950 : 3100) +
          (last.getMonth() === 11 && last.getFullYear() < 2026 ? 1200 : 0);
    const left = income - plan.reduce((sum, [, euros]) => sum + euros, 0);
    s.assign(month, longTerm, left);
    s.transfer(on(2), checking, depot, 100, longTerm, "ETF savings plan");
    s.transfer(on(28), checking, savings, left - 100, longTerm);
    // Covering overspending: money moved from Miscellaneous
    if (s.chance(0.25)) {
      s.assign(month, eatingOut, 40);
      s.assign(month, misc, -40);
    }

    if (y === 2024) s.transaction(on(31), checking, "Acme GmbH", [[s.inflow, 2950, "Salary"]]);
    if (m === 11 && y < 2026)
      s.transaction(on(15), checking, "Acme GmbH", [[s.inflow, 1200, "Bonus"]]);

    s.transaction(on(5), checking, "Stadtwerke", [[utilities, -s.between(78, 96)]]);
    if (m === 2 && y === 2025)
      s.transaction(on(20), checking, "Stadtwerke", [[utilities, 64.2, "Annual statement"]]);
    if (m === 2 && y === 2026)
      s.transaction(on(20), checking, "Stadtwerke", [[utilities, -112.4, "Annual statement"]]);
    s.transaction(on(15), checking, "Telekom", [[phone, -39.95]]);
    s.transaction(on(12), card, "Congstar", [[phone, -15]]);
    s.transaction(on(1), checking, "Deutsche Bahn", [[transport, -ticket, "Deutschlandticket"]]);
    if (s.chance(0.3))
      s.transaction(on(s.pick([9, 17, 24])), card, "Deutsche Bahn", [
        [transport, -s.between(19, 79)],
      ]);
    s.transaction(on(7), card, "Spotify", [[subscriptions, -11.99]]);
    s.transaction(on(3), checking, "Boulderhalle", [[hobbies, -52]]);
    if (s.chance(0.25))
      s.transaction(on(s.pick([11, 19, 26])), card, "Globetrotter", [
        [hobbies, -s.between(35, 140)],
      ]);

    for (const date of weekdays(month, 6)) {
      const store = s.pick(["REWE", "Edeka", "Aldi", "Lidl", "Wochenmarkt"]);
      const account = s.chance(0.25) ? card : checking;
      const total = s.between(28, 95);
      if (s.chance(0.17)) {
        const other = s.between(6, 25);
        s.transaction(date, account, store, [
          [groceries, -(total - other)],
          [household, -other, "Detergent, paper"],
        ]);
      } else {
        s.transaction(date, account, store, [[groceries, -total]]);
      }
    }
    for (let i = 3 + Math.floor(s.random() * 5); i > 0; i--) {
      s.transaction(
        on(1 + Math.floor(s.random() * 28)),
        s.chance(0.7) ? card : checking,
        s.pick(["Pizzeria Roma", "Sushi Ya", "Café Lotte", "Burger Bros", "Bäckerei Schmidt"]),
        [[eatingOut, -s.between(6, 42)]]
      );
    }
    if (s.chance(0.2))
      s.transaction(on(23), card, "Trattoria Sole", [[eatingOut, -s.between(70, 95), "Birthday"]]);
    if (s.chance(0.3))
      s.transaction(on(s.pick([4, 14, 22])), checking, "Apotheke", [[health, -s.between(6, 28)]]);
    if (m === 9)
      s.transaction(on(8), checking, "Zahnarztpraxis Kühn", [[health, -120, "Cleaning"]]);
    for (let i = Math.floor(s.random() * 3); i > 0; i--) {
      s.transaction(on(1 + Math.floor(s.random() * 28)), card, s.pick(["Amazon", "dm", "Ikea"]), [
        [misc, -s.between(5, 35)],
      ]);
    }
    if (m === 4 || m === 8) {
      s.transaction(on(10), card, "Deutsche Bahn", [[travel, -s.between(89, 140)]]);
      s.transaction(on(12), card, "Booking.com", [[travel, -s.between(280, 460)]]);
      s.transaction(on(14), card, "Trattoria Sole", [
        [travel, -30],
        [eatingOut, -s.between(15, 30), "Dessert on me"],
      ]);
    }
    if (m === 11) {
      for (let i = 0; i < 4; i++)
        s.transaction(on(5 + i * 4), card, s.pick(["Thalia", "Amazon", "Manufactum"]), [
          [gifts, -s.between(25, 90)],
        ]);
    } else if (s.chance(0.15)) {
      s.transaction(on(18), card, "Thalia", [[gifts, -s.between(20, 45), "Birthday present"]]);
    }
    if (y === 2024 && (m === 2 || m === 6))
      s.transaction(on(16), checking, "Fahrradladen Pedal", [[bike, -s.between(40, 85)]]);

    s.transaction(endOfMonth(month), savings, null, [[null, s.between(3, 15), "Interest"]]);
    s.transaction(endOfMonth(month), depot, null, [[null, s.between(-180, 260), "Market value"]]);
  }

  // A trip paid partly from savings, and the laptop the envelope saved for
  s.transfer(new Date(2025, 7, 1), savings, checking, 300, travel, "Top-up for the trip");
  s.transaction(new Date(2025, 8, 3), card, "Ferienwohnung Alpenblick", [[travel, -300]]);
  s.transaction(new Date(2026, 9, 14), card, "Apple Store", [[laptop, -1399]]);
  // Move Money from To Be Budgeted, as it was recorded before moves
  s.assign(new Date(2025, 6, 1), travel, 120);
  s.assign(new Date(2025, 6, 1), s.inflow, -120);
  s.assign(new Date(2026, 1, 1), gifts, 40);
  s.assign(new Date(2026, 1, 1), s.inflow, -40);

  s.goal(emergency, "available", 10000, start);
  s.goal(laptop, "available", 1500, start);
  s.goal(travel, "monthly_assignment", 150, new Date(2025, 2, 1));
  s.goal(hobbies, "monthly_assignment", 75, start, true);

  s.payOffCard(card, checking);
  s.imported(checking, new Date(2026, 10, 1));
  return s;
}

/** A shared household, two years: two incomes, a child, a mortgage, a car */
function household() {
  const s = new Sample("Alex & Jo", 2);
  const checking = s.account("Joint checking");
  const card = s.account("Joint credit card");
  const cash = s.account("Cash");
  const postbank = s.account("Postbank", "budget", true);
  const mortgage = s.account("Mortgage", "tracking");
  const dayMoney = s.account("Tagesgeld", "tracking");

  const home = s.group("Home");
  const mortgagePayment = s.envelope("Mortgage payment", home);
  const utilities = s.envelope("Utilities", home);
  const help = s.envelope("Household help", home);
  const repairs = s.envelope("Repairs", home);
  const family = s.group("Family");
  const groceries = s.envelope("Groceries", family, { favorite: true });
  const daycare = s.envelope("Daycare", family);
  const kids = s.envelope("Kids' clothes", family);
  const car = s.group("Car");
  const fuel = s.envelope("Fuel", car);
  const carInsurance = s.envelope("Car insurance", car);
  const carRepairs = s.envelope("Car repairs", car);
  const life = s.group("Life");
  const eatingOut = s.envelope("Eating out", life);
  const holidays = s.envelope("Holidays", life, { favorite: true });
  const gifts = s.envelope("Gifts", life);
  const subscriptions = s.envelope("Subscriptions", life);
  const saving = s.group("Saving");
  const savingsPlan = s.envelope("Savings plan", saving, {
    note: "What's left each month, moved to Tagesgeld",
  });
  s.group("Someday");
  const rainyDay = s.envelope("Rainy day", null);

  s.payee("REWE", ["REWE SAGT DANKE"]);
  s.payee("Edeka", ["EDEKA CENTER"]);
  s.payee("Shell", ["SHELL DEUTSCHLAND"]);

  const start = new Date(2025, 0, 1);
  s.transaction(start, checking, null, [[s.inflow, 4200, "Starting balance"]]);
  s.transaction(start, cash, null, [[s.inflow, 120, "Starting balance"]]);
  s.transaction(start, postbank, null, [[s.inflow, 300, "Starting balance"]]);
  s.transaction(start, mortgage, null, [[null, -248000, "Starting balance"]]);
  s.transaction(start, dayMoney, null, [[null, 6500, "Starting balance"]]);

  s.recurring(
    "FREQ=MONTHLY;BYMONTHDAY=25",
    schedule(new Date(2025, 0, 25), monthDay(25)),
    checking,
    "Nordwind AG",
    s.inflow,
    3400,
    "Alex's salary"
  );
  s.recurring(
    "FREQ=MONTHLY;BYMONTHDAY=-1",
    schedule(new Date(2025, 0, 31), monthDay(-1)),
    checking,
    "Stadt Leipzig",
    s.inflow,
    2300,
    "Jo's salary"
  );
  s.recurring(
    "FREQ=MONTHLY;BYMONTHDAY=1",
    schedule(start, monthDay(1)),
    checking,
    "Kita Sonnenschein",
    daycare,
    -380
  );
  s.recurring(
    "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1",
    schedule(start, (d) => addYears(d, 1)),
    checking,
    "Allianz",
    carInsurance,
    -640
  );
  s.recurring(
    "FREQ=WEEKLY;BYDAY=SA",
    schedule(new Date(2025, 0, 4), (d) => addDays(d, 7)),
    cash,
    "Wochenmarkt",
    groceries,
    -25
  );
  s.recurring(
    "FREQ=WEEKLY;INTERVAL=2;BYDAY=FR",
    schedule(new Date(2025, 0, 10), (d) => addDays(d, 14)),
    checking,
    "Putzfee Kowalski",
    help,
    -45
  );

  for (const month of months(start, new Date(2026, 11, 1))) {
    const y = month.getFullYear();
    const m = month.getMonth();
    const on = (d: number) => new Date(y, m, Math.min(d, getDaysInMonth(month)));

    const plan: [Ref, number][] = [
      [mortgagePayment, 1250],
      [utilities, 210],
      [help, 100],
      [repairs, 95],
      [groceries, 890],
      [daycare, 380],
      [kids, 75],
      [fuel, 165],
      [carInsurance, 55],
      [carRepairs, 50],
      [eatingOut, 125],
      [holidays, 200],
      [gifts, 30],
      [subscriptions, 31],
      [rainyDay, 300],
    ];
    for (const [envelope, euros] of plan) s.assign(month, envelope, euros);
    // Each month is funded by the last one's income; the first by the starting balances,
    // keeping a little to assign later
    const income = month === start ? 4400 : 3400 + 2300 + 255;
    const left = income - plan.reduce((sum, [, euros]) => sum + euros, 0);
    s.assign(month, savingsPlan, left);
    s.transfer(on(28), checking, dayMoney, left, savingsPlan);
    // The summer trip ran over: money moved from Rainy day
    if (m === 6) {
      s.assign(month, holidays, 800);
      s.assign(month, rainyDay, -800);
    }

    s.transaction(on(10), checking, "Familienkasse", [[s.inflow, 255, "Kindergeld"]]);
    s.transfer(on(1), checking, cash, 120, null, "ATM");
    s.transfer(on(28), checking, mortgage, 1250, mortgagePayment);
    s.transaction(on(28), mortgage, "Sparkasse", [[null, -s.between(690, 720), "Interest"]]);
    s.transaction(on(3), checking, "Stadtwerke", [[utilities, -s.between(150, 175)]]);
    s.transaction(on(18), checking, "Vodafone", [[utilities, -44.99]]);
    for (const [d, name, euros] of [
      [7, "Spotify Family", -17.99],
      [14, "Disney+", -9.99],
      [21, "iCloud", -2.99],
    ] as const)
      s.transaction(on(d), card, name, [[subscriptions, euros]]);

    for (const date of [...weekdays(month, 2), ...weekdays(month, 5)]) {
      const store = s.pick(["REWE", "Edeka", "Aldi", "dm"]);
      const total = s.between(45, 160);
      if (store === "dm") {
        s.transaction(date, checking, store, [
          [groceries, -total / 2],
          [kids, -total / 4, "Nappies"],
          [repairs, -total / 4, "Cleaning things"],
        ]);
      } else {
        s.transaction(date, s.chance(0.3) ? card : checking, store, [[groceries, -total]]);
      }
    }
    for (let i = 2 + Math.floor(s.random() * 2); i > 0; i--) {
      s.transaction(on(1 + Math.floor(s.random() * 28)), card, s.pick(["Shell", "Aral", "Jet"]), [
        [fuel, -s.between(48, 82)],
      ]);
    }
    for (let i = 2 + Math.floor(s.random() * 3); i > 0; i--) {
      s.transaction(
        on(1 + Math.floor(s.random() * 28)),
        card,
        s.pick(["Vapiano", "Thai Orchid", "Eiscafé Venezia"]),
        [[eatingOut, -s.between(12, 68)]]
      );
    }
    if (s.chance(0.35))
      s.transaction(on(20), card, s.pick(["H&M", "Vertbaudet", "Kinderladen"]), [
        [kids, -s.between(20, 90)],
      ]);
    if (s.chance(0.2))
      s.transaction(on(12), checking, "Hornbach", [[repairs, -s.between(30, 220)]]);
    if (m === 6) {
      s.transaction(on(5), card, "Fewo Ostsee", [[holidays, -1450]]);
      s.transaction(on(9), card, "Aral", [[holidays, -s.between(60, 90), "Fuel on the trip"]]);
      s.transaction(on(12), card, "Strandkorb Verleih", [[holidays, -96]]);
      s.transaction(on(14), card, "Fischbrötchen Nord", [[holidays, -s.between(400, 700)]]);
    }
    if (m === 10 && y === 2025)
      s.transaction(on(6), checking, "Autohaus Weber", [[carRepairs, -840, "Clutch"]]);
    if (m === 11)
      for (let i = 0; i < 5; i++)
        s.transaction(on(3 + i * 3), card, s.pick(["Thalia", "Spielwaren Krause", "Amazon"]), [
          [gifts, -s.between(20, 120)],
        ]);
    if (s.chance(0.4)) s.transaction(on(16), cash, "Bäckerei", [[eatingOut, -s.between(4, 12)]]);
    s.transaction(endOfMonth(month), dayMoney, null, [[null, s.between(8, 14), "Interest"]]);
  }

  // The old account was emptied and archived
  s.transfer(new Date(2025, 2, 15), postbank, checking, 300, null, "Closing the old account");
  s.transfer(new Date(2025, 10, 5), dayMoney, checking, 800, carRepairs, "For the clutch");

  s.goal(rainyDay, "available", 10000, start);
  s.goal(holidays, "monthly_assignment", 250, start);

  s.payOffCard(card, checking);
  s.imported(checking, new Date(2026, 9, 1));
  return s;
}

/** Two months, one of each odd case */
function starter() {
  const s = new Sample("Fresh start", 3);
  const giro = s.account("Girokonto");
  const wallet = s.account("Old wallet", "budget", true);
  const pension = s.account("Pension fund", "tracking");

  const bills = s.group("Bills");
  const rent = s.envelope("Rent", bills);
  const phone = s.envelope("Phone", bills);
  const living = s.group("Living");
  const food = s.envelope("Food", living);
  const fun = s.envelope("Fun", living);
  s.group("Empty group");
  const buffer = s.envelope("Buffer", null, { note: "No group" });

  s.payee("Lidl", ["LIDL DIENSTL GMBH"]);
  const nov = new Date(2026, 10, 1);
  const dec = new Date(2026, 11, 1);
  s.transaction(nov, giro, null, [[s.inflow, 1200, "Starting balance"]]);
  s.transaction(nov, wallet, null, [[s.inflow, 40, "Starting balance"]]);
  s.transaction(nov, pension, null, [[null, 3100, "Starting balance"]]);

  s.recurring(
    "FREQ=MONTHLY;BYMONTHDAY=1",
    schedule(nov, monthDay(1)),
    giro,
    "Wohnbau eG",
    rent,
    -600
  );

  for (const [envelope, euros] of [
    [rent, 600],
    [phone, 20],
    [food, 250],
    [fun, 80],
    [buffer, 100],
  ] as const)
    s.assign(nov, envelope, euros);
  s.assign(dec, rent, 600);
  s.assign(dec, food, 250);
  // Money given back to To Be Budgeted, and Move Money as it was recorded before moves
  s.assign(dec, fun, -20);
  s.assign(dec, phone, 50);
  s.assign(dec, s.inflow, -50);

  s.transaction(new Date(2026, 10, 4), giro, "Lidl", [[food, -42.3]]);
  s.transaction(new Date(2026, 10, 11), giro, "Lidl", [[food, -57.85]]);
  s.transaction(new Date(2026, 10, 14), giro, "Kino am Markt", [[fun, -24]]);
  s.transaction(new Date(2026, 10, 20), giro, "Freenet", [[phone, -19.99]]);
  s.transaction(new Date(2026, 10, 27), giro, "Arbeitgeber GmbH", [[s.inflow, 1850, "Salary"]]);
  s.transaction(new Date(2026, 11, 2), giro, "Kaufhaus", [
    [food, -18.5, "Snacks"],
    [fun, -22, "Board game"],
    [buffer, -9.5, "Umbrella"],
  ]);
  s.transaction(new Date(2026, 11, 4), giro, "Lidl", [[food, -38.1]]);
  s.transaction(new Date(2026, 11, 6), giro, "Unknown shop", [[null, -14.9]]);
  s.transaction(new Date(2026, 11, 8), giro, "Späti", [[fun, -95]]);
  s.transaction(new Date(2026, 11, 20), giro, "Freenet", [[phone, -19.99]], { scheduled: true });
  s.transfer(new Date(2026, 11, 1), wallet, giro, 40, null, "Emptied the old wallet");
  s.transfer(new Date(2026, 11, 3), giro, pension, 100, null, "Pension contribution, no envelope");
  s.transaction(new Date(2026, 10, 30), pension, null, [[null, 12.4, "Market value"]]);

  s.goal(buffer, "available", 1000, nov);
  s.goal(fun, "monthly_assignment", 80, nov, true);

  s.imported(giro, new Date(2026, 11, 1));
  return s;
}

mkdirSync("samples", { recursive: true });
for (const [file, sample] of [
  ["solo", solo()],
  ["household", household()],
  ["starter", starter()],
] as const) {
  writeFileSync(`samples/${file}.json`, sample.json());
}
