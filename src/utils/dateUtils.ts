import { format } from "date-fns";

/**
 * Formats a Date object to German date format (dd.MM.yyyy)
 * @param date The date to format
 * @returns Formatted date string (e.g., "25.12.2024")
 */
export function formatGermanDate(date: Date): string {
  return format(date, "dd.MM.yyyy");
}

/**
 * Parses a German date: "25.12.2024", "25.12.24", "25.12." or "25.12" (year of `reference`).
 * Two-digit years are 20xx. Returns null for anything else, including impossible dates.
 */
export function parseGermanDate(input: string, reference: Date = new Date()): Date | null {
  const match = /^\s*(\d{1,2})\.(\d{1,2})\.?(\d{2}|\d{4})?\s*$/.exec(input);
  if (!match) return null;
  const [, d, m, y] = match;
  const day = Number(d);
  const month = Number(m) - 1;
  const year =
    y === undefined ? reference.getFullYear() : y.length === 2 ? 2000 + Number(y) : Number(y);
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day)
    return null;
  return date;
}
