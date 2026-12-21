import { derivedId, MIN_HLC, type Replica, type Write } from "@peanuts/sync";
import { RRule } from "rrule";
import { link, plainDate } from "./fields";

export type Unit = "day" | "week" | "month" | "year";

/** A template's schedule (docs/sync.md §9.5) */
export interface Rule {
  every: number;
  unit: Unit;
  /** Monday = 1; for weeks */
  weekdays: number[] | null;
  /** Day of the month, clamped to its last day; null is the day of `start` */
  day: number | null;
  start: string;
  end: string | null;
}

const UNITS: Unit[] = ["day", "week", "month", "year"];

/** A rule from a cell value; null if it has the wrong shape */
export function readRule(v: unknown): Rule | null {
  if (typeof v !== "object" || v === null) return null;
  const { every, unit, weekdays, day, start, end } = v as Record<string, unknown>;
  if (!Number.isSafeInteger(every) || (every as number) < 1) return null;
  if (!UNITS.includes(unit as Unit)) return null;
  const startDate = plainDate(start);
  if (!startDate || (end !== null && !plainDate(end))) return null;
  if (day !== null && !(Number.isSafeInteger(day) && (day as number) >= 1 && (day as number) <= 31))
    return null;
  const days = Array.isArray(weekdays) && weekdays.length > 0 ? weekdays : null;
  const ascending = days?.every(
    (d, i) => Number.isSafeInteger(d) && d >= 1 && d <= 7 && (i === 0 || d > days[i - 1])
  );
  if (unit === "week" && !ascending) return null;
  return {
    every: every as number,
    unit: unit as Unit,
    weekdays: ascending ? (days as number[]) : null,
    day: day as number | null,
    start: startDate,
    end: end as string | null,
  };
}

const DAY_MS = 86400000;

/** Days since 1970-01-01 */
const toDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / DAY_MS;
};

const fromDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** Monday = 1 */
const weekdayOf = (day: number) => ((new Date(day * DAY_MS).getUTCDay() + 6) % 7) + 1;

/** The day `day` of month index `month` (year × 12 + month), clamped */
function dayInMonth(month: number, day: number) {
  const y = Math.floor(month / 12);
  const m = month % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(day, last)) / DAY_MS;
}

/** The rule's dates from `from` on, ascending */
function* datesFrom(rule: Rule, from: number): Generator<number> {
  const start = toDay(rule.start);
  const end = rule.end ? toDay(rule.end) : Number.POSITIVE_INFINITY;
  const low = Math.max(from, start);
  const { every } = rule;
  if (rule.unit === "day") {
    for (let d = start + Math.ceil((low - start) / every) * every; d <= end; d += every) yield d;
    return;
  }
  if (rule.unit === "week") {
    if (!rule.weekdays?.length) return;
    const monday = start - (weekdayOf(start) - 1);
    for (let w = Math.floor((low - monday) / 7 / every) * every; ; w += every) {
      for (const weekday of rule.weekdays ?? []) {
        const d = monday + w * 7 + weekday - 1;
        if (d > end) return;
        if (d >= low) yield d;
      }
    }
  }
  const [y, m, d] = rule.start.split("-").map(Number) as [number, number, number];
  const first = y * 12 + m - 1;
  const step = rule.unit === "year" ? every * 12 : every;
  const [ly, lm] = fromDay(low).split("-").map(Number) as [number, number];
  for (let k = Math.max(0, Math.floor((ly * 12 + lm - 1 - first) / step)); ; k++) {
    const date = dayInMonth(first + k * step, rule.day ?? d);
    if (date > end) return;
    if (date >= low) yield date;
  }
}

/** The rule's first date after `date` */
export function firstAfter(rule: Rule, date: string): string | null {
  for (const d of datesFrom(rule, toDay(date) + 1)) return fromDay(d);
  return null;
}

/** The rule's dates `d` with `after` < d ≤ `through` */
export function datesBetween(rule: Rule, after: string, through: string): string[] {
  const last = toDay(through);
  const dates: string[] = [];
  for (const d of datesFrom(rule, toDay(after) + 1)) {
    if (d > last) break;
    dates.push(fromDay(d));
  }
  return dates;
}

export function isRuleDate(rule: Rule, date: string): boolean {
  for (const d of datesFrom(rule, toDay(date))) return fromDay(d) === date;
  return false;
}

export const dayBefore = (date: string) => fromDay(toDay(date) - 1);

/** A transaction generated for, or converted into, a date of a template */
export interface Occurrence {
  id: string;
  occurrence: string;
  date: string | null;
  touched: boolean;
}

/** Showing rule 1: an untouched occurrence generated under an older rule */
export const isStale = (rule: Rule, o: Occurrence) =>
  !o.touched && o.occurrence >= rule.start && !isRuleDate(rule, o.occurrence);

const earlier = (a: Occurrence, b: Occurrence) =>
  a.occurrence < b.occurrence || (a.occurrence === b.occurrence && a.id < b.id);

/** Live occurrences of a template that are shown nowhere and counted nowhere */
export function hiddenOccurrences(
  rule: Rule,
  occurrences: Occurrence[],
  today: string
): Set<string> {
  const hidden = new Set<string>();
  const upcoming: Occurrence[] = [];
  for (const o of occurrences) {
    if (isStale(rule, o)) hidden.add(o.id);
    else if (o.date !== null && o.date > today) upcoming.push(o);
  }
  for (const o of upcoming) {
    if (o.touched) continue;
    if (upcoming.some((p) => p !== o && (p.touched || earlier(p, o)))) hidden.add(o.id);
  }
  return hidden;
}

const isLive = (fields: ReadonlyMap<string, { value: unknown }> | undefined) =>
  typeof fields?.get("created")?.value === "number" && fields.get("deleted")?.value !== true;

/** The occurrences to generate in every ledger of a replica (docs/sync.md §9.5) */
export function generateOccurrences(replica: Replica, today: string): Write[] {
  const writes: Write[] = [];
  for (const space of replica.spaceIds()) {
    if (!isLive(replica.record(space, "ledger"))) continue;
    const value = (record: string, field: string) => replica.value({ space, record, field });
    const liveLink = (v: unknown, prefix: string) => {
      const id = link(v, prefix);
      return id && isLive(replica.record(space, id)) ? id : null;
    };

    const byTemplate = new Map<string, Occurrence[]>();
    for (const id of replica.recordIds(space, "t")) {
      const template = link(value(id, "template"), "r");
      const occurrence = plainDate(value(id, "occurrence"));
      if (!template || !occurrence) continue;
      const touched = [...(replica.record(space, id)?.values() ?? [])].some(
        (e) => e.hlc !== MIN_HLC
      );
      const list = byTemplate.get(template) ?? [];
      list.push({ id, occurrence, date: plainDate(value(id, "date")), touched });
      byTemplate.set(template, list);
    }

    for (const id of replica.recordIds(space, "r")) {
      if (!isLive(replica.record(space, id))) continue;
      const rule = readRule(value(id, "rule"));
      const account = liveLink(value(id, "account"), "a");
      if (!rule || !account) continue;
      const horizon = firstAfter(rule, today);
      if (!horizon) continue;
      let floor = dayBefore(rule.start);
      for (const o of byTemplate.get(id) ?? [])
        if (!isStale(rule, o) && o.occurrence > floor) floor = o.occurrence;
      const payee = liveLink(value(id, "payee"), "p");
      const amount = value(id, "amount");
      const note = value(id, "note");
      const posting = {
        envelope: liveLink(value(id, "envelope"), "b"),
        amount: Number.isSafeInteger(amount) ? amount : 0,
        note: typeof note === "string" ? note : "",
      };
      for (const d of datesBetween(rule, floor, horizon)) {
        const record = derivedId("t", `occurrence|${id}|${d}`);
        if (replica.has(space, record)) continue;
        const cell = (field: string, v: unknown) => writes.push({ space, record, field, value: v });
        cell("account", account);
        cell("date", d);
        if (payee) cell("payee", payee);
        cell("postings", [posting]);
        cell("template", id);
        cell("occurrence", d);
        cell("created", toDay(d) * DAY_MS);
      }
    }
  }
  return writes;
}

const BYDAY = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** The RRULE a ledger file holds for a rule, with its start date */
export function toRRule(rule: Rule): string {
  const interval = rule.every > 1 ? `;INTERVAL=${rule.every}` : "";
  const day = rule.day ?? Number(rule.start.slice(8));
  const monthDay = `BYMONTHDAY=${day === 31 ? -1 : day}`;
  switch (rule.unit) {
    case "day":
      return `FREQ=DAILY${interval}`;
    case "week":
      return `FREQ=WEEKLY${interval};BYDAY=${(rule.weekdays ?? []).map((d) => BYDAY[d - 1]).join(",")}`;
    case "month":
      return `FREQ=MONTHLY${interval};${monthDay}`;
    case "year":
      return `FREQ=YEARLY${interval};BYMONTH=${Number(rule.start.slice(5, 7))};${monthDay}`;
  }
}

/** An RRULE string's rule with dates from `dtstart` on, as ledger files meant them */
export function rruleOf(rrule: string, dtstart: string): RRule {
  const parsed = RRule.fromString(rrule).options;
  // RRule keeps negative month days apart; its constructor takes them together
  const monthDays = [...(parsed.bymonthday ?? []), ...(parsed.bynmonthday ?? [])];
  const [y, m, d] = dtstart.split("-").map(Number) as [number, number, number];
  return new RRule({
    freq: parsed.freq,
    interval: parsed.interval,
    wkst: parsed.wkst,
    count: parsed.count,
    until: parsed.until,
    bysetpos: parsed.bysetpos,
    bymonth: parsed.bymonth,
    bymonthday: monthDays.length > 0 ? monthDays : undefined,
    byyearday: parsed.byyearday,
    byweekno: parsed.byweekno,
    byweekday: parsed.byweekday,
    dtstart: new Date(Date.UTC(y, m - 1, d)),
    byhour: [0],
    byminute: [0],
    bysecond: [0],
  });
}

const utcDate = (date: string) => new Date(toDay(date) * DAY_MS);

/**
 * A ledger file's template schedule as a rule: it starts at the old rule's first date after
 * `lastGenerated`, or on or after `start` if that's null.
 */
export function ruleFromRRule(
  rrule: string,
  start: string,
  end: string | null,
  lastGenerated: string | null
): Rule {
  const old = rruleOf(rrule, start);
  const next = lastGenerated
    ? old.after(utcDate(lastGenerated), false)
    : old.after(utcDate(start), true);
  const first = next ? fromDay(Math.round(next.getTime() / DAY_MS)) : dayBefore(start);
  const { freq, interval, byweekday, bymonthday, bynmonthday } = old.options;
  const every = Math.max(1, interval ?? 1);
  const monthDay = bynmonthday?.length ? 31 : (bymonthday?.[0] ?? null);
  const base = { every, weekdays: null, day: null, start: next ? first : start, end };
  switch (freq) {
    case RRule.DAILY:
      return { ...base, unit: "day" };
    case RRule.WEEKLY: {
      const days = (byweekday ?? []).map((d) => d + 1).sort((a, b) => a - b);
      return {
        ...base,
        unit: "week",
        weekdays: days.length ? [...new Set(days)] : [weekdayOf(toDay(base.start))],
      };
    }
    case RRule.YEARLY:
      return { ...base, unit: "year", day: monthDay };
    default:
      return { ...base, unit: "month", day: monthDay };
  }
}
