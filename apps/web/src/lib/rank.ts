/** Lowercased, without diacritics, so "cafe" finds "Café" */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

/** Whether two names are the same entry: case and surrounding spaces don't count */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * How well `label` matches `query`, lower is better: exact, prefix, word prefix, substring.
 * Every word of the query has to occur in the label; null if one doesn't.
 */
export function rank(label: string, query: string): number | null {
  const text = normalize(label);
  const q = normalize(query);
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.every((w) => text.includes(w))) return null;
  if (text === q) return 0;
  if (text.startsWith(q)) return 1;
  if (text.split(/[\s\-/&.,]+/).some((part) => part.startsWith(words[0]!))) return 2;
  return 3;
}

/** The items matching `query`, best first; items that rank the same keep their order */
export function ranked<T>(items: readonly T[], query: string, labelOf: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, rank: rank(labelOf(item), query) }))
    .filter((entry): entry is typeof entry & { rank: number } => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}
