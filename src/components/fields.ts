import { cn } from "@/lib/utils";

/** Styling of the text inputs of forms */
export const inputClass = cn(
  "h-9 w-full rounded-md border border-input bg-white px-3 py-1",
  "text-sm shadow-sm transition-colors",
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
  "disabled:cursor-not-allowed disabled:opacity-50"
);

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
