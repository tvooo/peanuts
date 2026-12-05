import { runInAction } from "mobx";
import type { Account } from "@/models/Account";
import type { Ledger } from "@/models/Ledger";
import { Transaction } from "@/models/Transaction";
import type { Transfer } from "@/models/Transfer";

/** A row of an account the user can act on */
export type Entry = Transaction | Transfer;

type Status = "open" | "cleared";

/** Clearing status of an entry as seen from `account` (transfers have one per side) */
export function statusInAccount(entry: Entry, account: Account): Status {
  if (entry instanceof Transaction) return entry.status;
  return entry.toAccount?.id === account.id ? entry.toStatus : entry.fromStatus;
}

function setStatusInAccount(entry: Entry, account: Account, status: Status) {
  if (entry instanceof Transaction) entry.status = status;
  else if (entry.toAccount?.id === account.id) entry.toStatus = status;
  else entry.fromStatus = status;
}

/** "transaction", "transfer" or "3 entries" */
export function describeEntries(entries: Entry[]): string {
  if (entries.length !== 1) return `${entries.length} entries`;
  return entries[0] instanceof Transaction ? "transaction" : "transfer";
}

/** Deletes entries; returns a function that restores them */
export function deleteEntries(ledger: Ledger, entries: Entry[]): () => void {
  runInAction(() => {
    for (const entry of entries) {
      if (entry instanceof Transaction) ledger.deleteTransaction(entry);
      else ledger.deleteTransfer(entry);
    }
  });
  return () =>
    runInAction(() => {
      // Deleting leaves an entry intact, postings included: putting it back restores it
      for (const entry of entries) {
        if (entry instanceof Transaction) {
          ledger.transactions.push(entry);
          ledger.transactionPostings.push(...entry.postings);
        } else {
          ledger.transfers.push(entry);
        }
      }
      ledger.incrementVersion();
    });
}

/** Marks entries cleared or uncleared in `account`; returns a function that restores them */
export function setCleared(
  ledger: Ledger,
  account: Account,
  entries: Entry[],
  cleared: boolean
): () => void {
  const before = entries.map((entry) => statusInAccount(entry, account));
  const apply = (status: (index: number) => Status) =>
    runInAction(() => {
      entries.forEach((entry, i) => {
        setStatusInAccount(entry, account, status(i));
      });
      ledger.incrementVersion();
    });
  apply(() => (cleared ? "cleared" : "open"));
  return () => apply((i) => before[i]!);
}
