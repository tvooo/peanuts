import { describe, expect, it } from "vitest";
import {
  applyFilters,
  emptyFilterState,
  type FilterSpec,
  type FilterState,
  isFilterActive,
  matchesFilters,
  setToggle,
} from "./filters";

type Item = { name: string; note?: string; done: boolean; pinned?: boolean };

const spec: FilterSpec<Item> = {
  searchText: (item) => [item.name, item.note],
  toggles: [{ id: "open", label: "Open", matches: (item) => !item.done }],
  alwaysInclude: (item) => item.pinned === true,
};

const items: Item[] = [
  { name: "Groceries", note: "weekly", done: true },
  { name: "Rent", done: false },
  { name: "Pinned", done: true, pinned: true },
];

const withQuery = (query: string): FilterState => ({ ...emptyFilterState, query });

describe("filters", () => {
  it("returns the same array when no filter is active", () => {
    expect(applyFilters(items, spec, emptyFilterState)).toBe(items);
    expect(isFilterActive(withQuery("  "))).toBe(false);
  });

  it("matches the query case-insensitively against any search text", () => {
    expect(applyFilters(items, spec, withQuery("GROC")).map((i) => i.name)).toEqual([
      "Groceries",
      "Pinned",
    ]);
    expect(applyFilters(items, spec, withQuery("week")).map((i) => i.name)).toEqual([
      "Groceries",
      "Pinned",
    ]);
  });

  it("applies enabled toggles and combines them with the query", () => {
    const open = setToggle(emptyFilterState, "open", true);
    expect(applyFilters(items, spec, open).map((i) => i.name)).toEqual(["Rent", "Pinned"]);
    expect(applyFilters(items, spec, { ...open, query: "groc" }).map((i) => i.name)).toEqual([
      "Pinned",
    ]);
    expect(setToggle(open, "open", false)).toEqual(emptyFilterState);
  });

  it("ignores unknown toggle ids", () => {
    const state = setToggle(emptyFilterState, "nope", true);
    expect(matchesFilters(items[0], spec, state)).toBe(true);
  });
});
