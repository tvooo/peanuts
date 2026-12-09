import { createContext, useContext } from "react";
import { cn } from "@/lib/utils";

/** Text fields of forms, outside tables */
export const inputClass = cn(
  "h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink",
  "transition-[color,box-shadow,border-color] placeholder:text-ink-faint",
  "focus-visible:border-selection focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-selection-soft",
  "aria-invalid:border-issue aria-invalid:bg-issue-soft/30",
  "disabled:cursor-not-allowed disabled:opacity-50"
);

/** Text fields inside table rows */
export const cellInputClass = cn(
  "h-7 w-full rounded-sm border-0 bg-surface px-2 text-sm text-ink ring-1 ring-line",
  "transition-[color,box-shadow,background-color] placeholder:text-ink-faint",
  "focus-visible:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-selection",
  "aria-invalid:bg-issue-soft",
  "disabled:cursor-not-allowed disabled:opacity-50"
);

const CellFieldsContext = createContext(false);

/** Gives the fields inside it the table style */
export const CellFields = CellFieldsContext.Provider;

/** The field style for where the field is rendered */
export function useFieldClass() {
  return useContext(CellFieldsContext) ? cellInputClass : inputClass;
}

const TABBABLE =
  "input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])";

/** Moves focus to the field after `element`, as Tab would (popups excluded) */
export function focusNextField(element: HTMLElement) {
  const fields = [...document.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      el.offsetParent !== null &&
      !el.closest("[data-radix-popper-content-wrapper]")
  );
  const index = fields.indexOf(element);
  if (index !== -1) fields[index + 1]?.focus();
}
