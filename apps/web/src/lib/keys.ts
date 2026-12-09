// Keyboard shortcuts as strings: "mod+k", "shift+arrowdown", "delete", "e".
// `mod` is ⌘ on macOS and Ctrl elsewhere.

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Whether the event is the shortcut: exactly these modifiers, this key */
export function matches(
  shortcut: string,
  e: KeyboardEvent | React.KeyboardEvent,
  mac = isMac
): boolean {
  const parts = shortcut.toLowerCase().split("+");
  const key = parts.pop();
  const mod = parts.includes("mod");
  return (
    e.key.toLowerCase() === key &&
    (mac ? e.metaKey : e.ctrlKey) === mod &&
    (mac ? e.ctrlKey : e.metaKey) === false &&
    e.shiftKey === parts.includes("shift") &&
    e.altKey === parts.includes("alt")
  );
}

const SYMBOLS: Record<string, string> = {
  mod: isMac ? "⌘" : "Ctrl+",
  shift: "⇧",
  alt: isMac ? "⌥" : "Alt+",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  enter: "↵",
  escape: "Esc",
  delete: "⌦",
  backspace: "⌫",
  " ": "Space",
};

/** How a shortcut is shown: "⌘K", "⇧↓", "E" */
export function keyLabel(shortcut: string): string {
  return shortcut
    .toLowerCase()
    .split("+")
    .map((part) => SYMBOLS[part] ?? part.toUpperCase())
    .join("");
}

/** Whether keys typed at `target` belong to it rather than to page shortcuts */
export function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    !!target.closest(
      'input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"], [data-radix-popper-content-wrapper]'
    )
  );
}
