import { describe, expect, it } from "vitest";
import { matches } from "./keys";

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  ({
    key: k,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  }) as KeyboardEvent;

describe("matches", () => {
  it("needs exactly the modifiers given", () => {
    expect(matches("e", key("e"))).toBe(true);
    expect(matches("e", key("E", { shiftKey: true }))).toBe(false);
    expect(matches("shift+arrowdown", key("ArrowDown", { shiftKey: true }))).toBe(true);
    expect(matches("arrowdown", key("ArrowDown", { shiftKey: true }))).toBe(false);
  });

  it("reads mod as ⌘ on macOS and Ctrl elsewhere", () => {
    expect(matches("mod+k", key("k", { metaKey: true }), true)).toBe(true);
    expect(matches("mod+k", key("k", { ctrlKey: true }), true)).toBe(false);
    expect(matches("mod+k", key("k", { ctrlKey: true }), false)).toBe(true);
    expect(matches("mod+k", key("k"), false)).toBe(false);
  });
});
