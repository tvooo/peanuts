import { describe, expect, it } from "vitest";
import { parseGermanDate } from "./dateUtils";

const ref = new Date(2026, 11, 3);
const ymd = (d: Date | null) => d && [d.getFullYear(), d.getMonth() + 1, d.getDate()];

describe("parseGermanDate", () => {
  it.each([
    ["25.12.2024", [2024, 12, 25]],
    ["25.12.24", [2024, 12, 25]],
    ["1.3.26", [2026, 3, 1]],
    ["25.12.", [2026, 12, 25]],
    ["25.12", [2026, 12, 25]],
    [" 01.03.2026 ", [2026, 3, 1]],
  ])("parses %s", (input, expected) => {
    expect(ymd(parseGermanDate(input, ref))).toEqual(expected);
  });

  it.each([
    "",
    "25",
    "25.",
    "01.03.202",
    "01.03.2",
    "31.02.2026",
    "00.01.2026",
    "1.13.2026",
    "25.12.2024x",
  ])("rejects %s", (input) => {
    expect(parseGermanDate(input, ref)).toBeNull();
  });
});
