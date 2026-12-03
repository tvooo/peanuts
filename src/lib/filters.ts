/**
 * Shared filtering model. A view describes what can be filtered with a
 * `FilterSpec`; the user's choices live in a `FilterState`; `applyFilters`
 * narrows a list. `FilterBar` renders the UI for any spec.
 */

export interface FilterToggle<T> {
  id: string;
  label: string;
  /** Whether the item passes when this toggle is enabled */
  matches: (item: T) => boolean;
}

export interface FilterSpec<T> {
  /** Strings the free-text query is matched against (case-insensitive substring) */
  searchText: (item: T) => ReadonlyArray<string | null | undefined>;
  /** Boolean filters; every enabled toggle must match */
  toggles?: ReadonlyArray<FilterToggle<T>>;
  /** Items that bypass filtering entirely */
  alwaysInclude?: (item: T) => boolean;
}

export interface FilterState {
  query: string;
  enabledToggles: ReadonlySet<string>;
}

export const emptyFilterState: FilterState = { query: "", enabledToggles: new Set() };

export function isFilterActive(state: FilterState): boolean {
  return state.query.trim() !== "" || state.enabledToggles.size > 0;
}

export function setToggle(state: FilterState, id: string, enabled: boolean): FilterState {
  const enabledToggles = new Set(state.enabledToggles);
  if (enabled) enabledToggles.add(id);
  else enabledToggles.delete(id);
  return { ...state, enabledToggles };
}

export function matchesFilters<T>(item: T, spec: FilterSpec<T>, state: FilterState): boolean {
  if (spec.alwaysInclude?.(item)) return true;

  const query = state.query.trim().toLowerCase();
  if (query && !spec.searchText(item).some((text) => text?.toLowerCase().includes(query))) {
    return false;
  }

  for (const toggle of spec.toggles ?? []) {
    if (state.enabledToggles.has(toggle.id) && !toggle.matches(item)) return false;
  }
  return true;
}

export function applyFilters<T>(items: T[], spec: FilterSpec<T>, state: FilterState): T[] {
  if (!isFilterActive(state)) return items;
  return items.filter((item) => matchesFilters(item, spec, state));
}
