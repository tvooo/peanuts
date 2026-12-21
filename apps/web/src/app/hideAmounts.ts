import { useSyncExternalStore } from "react";

// Hiding amounts blurs every `.amount` (see globals.css), for when someone can see the screen.
// Kept on this device, not in the ledger.
const KEY = "peanuts:hideAmounts";
export const HIDE_AMOUNTS_KEYS = ["shift+h"];
const listeners = new Set<() => void>();
let hidden = read();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function apply(value: boolean) {
  hidden = value;
  document.documentElement.toggleAttribute("data-hide-amounts", value);
  for (const listener of listeners) listener();
}

export function setAmountsHidden(value: boolean) {
  try {
    if (value) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // Applied, though not kept
  }
  apply(value);
}

/** Applies the setting before the first render, and follows other tabs */
export function applyHiddenAmounts() {
  apply(hidden);
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) apply(read());
  });
}

export function useAmountsHidden(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => hidden
  );
}
