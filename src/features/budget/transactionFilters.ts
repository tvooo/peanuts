import type { FilterSpec } from "@/lib/filters";
import type { Account } from "@/models/Account";
import { BalanceAssertion } from "@/models/BalanceAssertion";
import { Transaction } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import { formatCurrency } from "@/utils/formatting";
import { statusInAccount } from "./entryActions";

export type AccountRow = Transaction | Transfer | BalanceAssertion;

export function transactionFilters(account: Account): FilterSpec<AccountRow> {
  return {
    alwaysInclude: (row) => row instanceof BalanceAssertion,
    searchText: (row) => {
      if (row instanceof Transaction) {
        return [
          row.payee?.name,
          ...row.postings.flatMap((p) => [p.budget?.name, p.note]),
          formatCurrency(row.amount),
        ];
      }
      if (row instanceof Transfer) {
        return [
          row.note,
          row.fromAccount?.name,
          row.toAccount?.name,
          row.budget?.name,
          formatCurrency(row.amount),
        ];
      }
      return [];
    },
    toggles: [
      {
        id: "uncleared",
        label: "Uncleared",
        matches: (row) =>
          !(row instanceof BalanceAssertion) && statusInAccount(row, account) === "open",
      },
    ],
  };
}
