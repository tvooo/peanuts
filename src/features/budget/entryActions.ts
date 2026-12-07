import { runInAction } from "mobx";
import type { Account } from "@/models/Account";
import type { Ledger } from "@/models/Ledger";
import type { Payee } from "@/models/Payee";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";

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

/**
 * Replaces a transaction in `account` with a transfer to or from `other`, keeping the
 * date, note, status and import link. Returns the transfer and a function that undoes it.
 */
export function transactionToTransfer(
  ledger: Ledger,
  account: Account,
  transaction: Transaction,
  other: Account
): { transfer: Transfer; undo: () => void } {
  return runInAction(() => {
    const transfer = new Transfer({ ledger, id: null });
    const outgoing = transaction.amount < 0;
    transfer.date = transaction.date;
    transfer.amount = Math.abs(transaction.amount);
    transfer.note = transaction.postings[0]?.note ?? "";
    transfer.fromAccount = outgoing ? account : other;
    transfer.toAccount = outgoing ? other : account;
    // Keep the link to the imported statement row, so re-importing an overlapping export still
    // recognises this movement
    if (transaction.importId) {
      if (outgoing) transfer.fromImportId = transaction.importId;
      else transfer.toImportId = transaction.importId;
    }
    if (outgoing) transfer.fromStatus = transaction.status;
    else transfer.toStatus = transaction.status;
    ledger.transfers.push(transfer);

    const restore = deleteEntries(ledger, [transaction]);
    const undo = () => {
      deleteEntries(ledger, [transfer]);
      restore();
    };
    return { transfer, undo };
  });
}

/**
 * Replaces a transfer with a transaction in `account`, keeping that side's status and import
 * link. With a payee, the transaction gets it, and the payee's last category unless the transfer
 * had one. In a tracking account the transaction gets no category.
 */
export function transferToTransaction(
  ledger: Ledger,
  account: Account,
  transfer: Transfer,
  payee: Payee | null = null
): Transaction {
  return runInAction(() => {
    const outgoing = transfer.fromAccount?.id === account.id;
    const posting = new TransactionPosting({ ledger, id: null });
    posting.note = transfer.note;
    posting.budget =
      account.type === "tracking"
        ? null
        : (transfer.budget ?? (payee && ledger.getLastBudgetForPayee(payee.id)) ?? null);
    posting.amount = outgoing ? -Math.abs(transfer.amount) : Math.abs(transfer.amount);

    const transaction = new Transaction({ ledger, id: null });
    transaction.account = account;
    transaction.payee = payee;
    transaction.date = transfer.date;
    transaction.importId = transfer.importIdFor(account);
    transaction.status = outgoing ? transfer.fromStatus : transfer.toStatus;
    transaction.postings.push(posting);

    ledger.transactionPostings.push(posting);
    ledger.transactions.push(transaction);
    ledger.deleteTransfer(transfer);
    return transaction;
  });
}
