import { describe, expect, it } from "vitest";
import {
  datesBetween,
  firstAfter,
  hiddenOccurrences,
  isRuleDate,
  type Occurrence,
  type Rule,
  readRule,
  rruleOf,
  ruleFromRRule,
  toRRule,
} from "./repeats";

const utc = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
};

const rule = (r: Partial<Rule>): Rule => ({
  every: 1,
  unit: "month",
  weekdays: null,
  day: null,
  start: "2026-01-31",
  end: null,
  ...r,
});

describe("dates of a rule", () => {
  it("clamps a month's day to its last day", () => {
    expect(datesBetween(rule({ day: 31 }), "2026-01-01", "2026-05-31")).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
    ]);
  });

  it("uses the day of start without a day, from start on", () => {
    expect(datesBetween(rule({ start: "2026-01-15" }), "2025-12-01", "2026-03-31")).toEqual([
      "2026-01-15",
      "2026-02-15",
      "2026-03-15",
    ]);
    expect(datesBetween(rule({ start: "2026-01-15", day: 1 }), "2026-01-01", "2026-03-31")).toEqual(
      ["2026-02-01", "2026-03-01"]
    );
  });

  it("counts every nth month and year from the month of start", () => {
    expect(
      datesBetween(rule({ every: 3, day: 1, start: "2026-02-01" }), "2026-01-01", "2026-12-31")
    ).toEqual(["2026-02-01", "2026-05-01", "2026-08-01", "2026-11-01"]);
    expect(
      datesBetween(rule({ unit: "year", day: 29, start: "2024-02-29" }), "2024-01-01", "2026-12-31")
    ).toEqual(["2024-02-29", "2025-02-28", "2026-02-28"]);
  });

  it("takes weekdays of every nth Monday-based week from the week of start", () => {
    // 2026-12-09 is a Wednesday
    const r = rule({ unit: "week", every: 2, weekdays: [1, 5], start: "2026-12-09" });
    expect(datesBetween(r, "2026-12-01", "2027-01-10")).toEqual([
      "2026-12-11",
      "2026-12-21",
      "2026-12-25",
      "2027-01-04",
      "2027-01-08",
    ]);
  });

  it("counts days, and stops at the end", () => {
    const r = rule({ unit: "day", every: 10, start: "2026-12-01", end: "2026-12-25" });
    expect(datesBetween(r, "2026-11-01", "2027-12-31")).toEqual([
      "2026-12-01",
      "2026-12-11",
      "2026-12-21",
    ]);
    expect(firstAfter(r, "2026-12-21")).toBeNull();
    expect(firstAfter(r, "2026-12-01")).toBe("2026-12-11");
    expect(isRuleDate(r, "2026-12-11")).toBe(true);
    expect(isRuleDate(r, "2026-12-12")).toBe(false);
  });
});

describe("readRule", () => {
  it("reads a valid rule in its key order", () => {
    const value = {
      end: null,
      start: "2026-12-01",
      day: 31,
      weekdays: null,
      unit: "month",
      every: 1,
    };
    expect(JSON.stringify(readRule(value))).toBe(
      '{"every":1,"unit":"month","weekdays":null,"day":31,"start":"2026-12-01","end":null}'
    );
  });

  it("reads a rule of the wrong shape as null", () => {
    const good = rule({});
    for (const bad of [
      null,
      "monthly",
      { ...good, every: 0 },
      { ...good, unit: "fortnight" },
      { ...good, day: 32 },
      { ...good, start: "2026-02-30" },
      { ...good, end: "soon" },
      { ...good, unit: "week", weekdays: null },
      { ...good, unit: "week", weekdays: [3, 1] },
      { ...good, unit: "week", weekdays: [0] },
    ])
      expect(readRule(bad)).toBeNull();
    expect(readRule({ ...good, weekdays: "ignored" })?.weekdays).toBeNull();
  });
});

describe("rules from ledger files", () => {
  it("start at the old rule's first date after the last generated one", () => {
    expect(ruleFromRRule("FREQ=MONTHLY;BYMONTHDAY=-1", "2025-01-31", null, "2026-12-31")).toEqual(
      rule({ day: 31, start: "2027-01-31" })
    );
    expect(ruleFromRRule("FREQ=MONTHLY;BYMONTHDAY=1", "2026-04-03", null, null)).toEqual(
      rule({ day: 1, start: "2026-05-01" })
    );
    expect(
      ruleFromRRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR", "2025-01-10", "2027-06-30", "2026-12-11")
    ).toEqual(
      rule({ unit: "week", every: 2, weekdays: [5], start: "2026-12-25", end: "2027-06-30" })
    );
    expect(
      ruleFromRRule("FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=3", "2024-01-03", null, "2027-01-03")
    ).toEqual(rule({ unit: "year", day: 3, start: "2028-01-03" }));
  });

  it("give the old rule's dates from there on, and write back as the same RRULE", () => {
    for (const [rrule, start, last] of [
      ["FREQ=MONTHLY;BYMONTHDAY=-1", "2025-01-31", "2026-12-31"],
      ["FREQ=MONTHLY;BYMONTHDAY=25", "2025-01-25", "2026-12-25"],
      ["FREQ=WEEKLY;BYDAY=SA", "2025-01-04", "2026-12-12"],
      ["FREQ=WEEKLY;INTERVAL=2;BYDAY=FR", "2025-01-10", "2026-12-11"],
      ["FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1", "2025-01-01", "2027-01-01"],
    ] as const) {
      const converted = ruleFromRRule(rrule, start, null, last);
      const old = rruleOf(rrule, start);
      const expected = old
        .between(utc(last), utc("2031-01-01"))
        .map((d) => d.toISOString().slice(0, 10));
      expect(datesBetween(converted, last, "2030-12-31")).toEqual(expected);
      expect(toRRule(converted)).toBe(rrule);
    }
  });
});

describe("showing occurrences", () => {
  const r = rule({ day: 15, start: "2026-10-15" });
  const o = (id: string, occurrence: string, touched = false): Occurrence => ({
    id,
    occurrence,
    date: occurrence,
    touched,
  });

  it("hides untouched ones of an older rule from the new start on", () => {
    const changed = { ...r, day: 20, start: "2026-11-01" };
    const hidden = hiddenOccurrences(
      changed,
      [o("a", "2026-10-15"), o("b", "2026-11-15"), o("c", "2026-11-15", true)],
      "2026-12-09"
    );
    expect([...hidden]).toEqual(["b"]);
  });

  it("shows one upcoming: a touched one, else the earliest", () => {
    const today = "2026-12-09";
    expect([...hiddenOccurrences(r, [o("b", "2027-01-15"), o("a", "2026-12-15")], today)]).toEqual([
      "b",
    ]);
    expect([
      ...hiddenOccurrences(r, [o("b", "2027-01-15", true), o("a", "2026-12-15")], today),
    ]).toEqual(["a"]);
    expect([...hiddenOccurrences(r, [o("a", "2026-12-15"), o("b", "2026-11-15")], today)]).toEqual(
      []
    );
  });
});
