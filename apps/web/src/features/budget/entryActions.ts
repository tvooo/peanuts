import { derivedId } from "@peanuts/sync";
import type { Account } from "@/models/Account";
import type { Entry, Ledger } from "@/models/Ledger";
import type { Payee } from "@/models/Payee";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import { addPayee } from "./newEntries";

export type { Entry };

type Status = "open" | "cleared";

/** Clearing status of an entry as seen from `account` (transfers have one per side) */
export function statusInAccount(entry: Entry, account: Account): Status {
  if (entry instanceof Transaction) return entry.status;
  return entry.toAccount?.id === account.id ? entry.toStatus : entry.fromStatus;
}

function setStatusInAccount(ledger: Ledger, entry: Entry, account: Account, status: Status) {
  if (entry instanceof Transaction)
    ledger.change(entry, (t) => {
      t.status = status;
    });
  else
    ledger.change(entry, (t) => {
      if (t.toAccount?.id === account.id) t.toStatus = status;
      else t.fromStatus = status;
    });
}

/** "transaction", "transfer" or "3 entries" */
export function describeEntries(entries: Entry[]): string {
  if (entries.length !== 1) return `${entries.length} entries`;
  return entries[0] instanceof Transaction ? "transaction" : "transfer";
}

/** Deletes entries; returns a function that restores them */
export function deleteEntries(ledger: Ledger, entries: Entry[]): () => void {
  ledger.act(() => {
    for (const entry of entries) ledger.remove(entry);
  });
  return () =>
    ledger.act(() => {
      for (const entry of entries) ledger.restore(entry);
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
    ledger.act(() => {
      entries.forEach((entry, i) => {
        setStatusInAccount(ledger, entry, account, status(i));
      });
    });
  apply(() => (cleared ? "cleared" : "open"));
  return () => apply((i) => before[i]!);
}

/**
 * Replaces a transaction in `account` with a transfer to or from `other`, keeping the
 * date, note, status and import link. Returns the transfer and a function that undoes it.
 * Devices converting the same transaction make one transfer.
 */
export function transactionToTransfer(
  ledger: Ledger,
  account: Account,
  transaction: Transaction,
  other: Account
): { transfer: Transfer; undo: () => void } {
  return ledger.act(() => {
    const transfer = new Transfer({ ledger, id: derivedId("x", `convert|${transaction.id}`) });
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
    ledger.add(transfer);
    ledger.remove(transaction);
    const undo = () =>
      ledger.act(() => {
        ledger.remove(transfer);
        ledger.restore(transaction);
      });
    return { transfer, undo };
  });
}

/**
 * Replaces a transfer with a transaction in `account`, keeping that side's status and import
 * link. With a payee, the transaction gets it, and the payee's last category unless the transfer
 * had one. In a tracking account the transaction gets no category. Devices converting the same
 * transfer make one transaction.
 */
export function transferToTransaction(
  ledger: Ledger,
  account: Account,
  transfer: Transfer,
  payee: Payee | null = null
): Transaction {
  return ledger.act(() => {
    payee = addPayee(ledger, payee);
    const outgoing = transfer.fromAccount?.id === account.id;
    const posting = new TransactionPosting({ ledger, id: null });
    posting.note = transfer.note;
    posting.budget =
      account.type === "tracking"
        ? null
        : (transfer.budget ?? (payee && ledger.getLastBudgetForPayee(payee.id)) ?? null);
    posting.amount = outgoing ? -Math.abs(transfer.amount) : Math.abs(transfer.amount);

    const transaction = new Transaction({ ledger, id: derivedId("t", `convert|${transfer.id}`) });
    transaction.account = account;
    transaction.payee = payee;
    transaction.date = transfer.date;
    transaction.importId = transfer.importIdFor(account);
    transaction.status = outgoing ? transfer.fromStatus : transfer.toStatus;
    transaction.postings = [posting];
    ledger.add(transaction);
    ledger.remove(transfer);
    return transaction;
  });
}
