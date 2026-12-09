import { describe, expect, it } from "vitest";
import { rank, ranked } from "./rank";

describe("rank", () => {
  it("orders exact, prefix, word prefix, substring", () => {
    expect(rank("Rewe", "rewe ")).toBe(0);
    expect(rank("Rewe City", "rew")).toBe(1);
    expect(rank("Penny Rewe", "rew")).toBe(2);
    expect(rank("Brewery", "rew")).toBe(3);
    expect(rank("Aldi", "rew")).toBeNull();
  });

  it("needs every word and ignores diacritics", () => {
    expect(rank("Café Central", "central cafe")).not.toBeNull();
    expect(rank("Café Central", "cafe nord")).toBeNull();
  });

  it("sorts stably by rank", () => {
    const items = ["Brewery", "Penny Rewe", "Rewe City", "Rewe"];
    expect(ranked(items, "rewe", (s) => s)).toEqual(["Rewe", "Rewe City", "Penny Rewe", "Brewery"]);
  });
});
