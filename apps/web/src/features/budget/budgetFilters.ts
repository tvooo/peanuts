import type { FilterSpec } from "@/lib/filters";
import type { Budget } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";

export function budgetFilters(ledger: Ledger, month: Date): FilterSpec<Budget> {
  return {
    searchText: (budget) => [budget.name, budget.budgetCategory?.name],
    toggles: [
      {
        id: "overspent",
        label: "Overspent",
        matches: (budget) => ledger.budgetAvailableForMonth(budget, month) < 0,
      },
    ],
  };
}
