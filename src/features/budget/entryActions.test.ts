import { describe, expect, it } from "vitest";
import { Account } from "@/models/Account";
import { Budget } from "@/models/Budget";
import { Ledger } from "@/models/Ledger";
import { Payee } from "@/models/Payee";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import {
  deleteEntries,
  setCleared,
  statusInAccount,
  transactionToTransfer,
  transferToTransaction,
} from "./entryActions";

function setup() {
  const ledger = new Ledger();
  const account = new Account({ ledger, id: null });
  const other = new Account({ ledger, id: null });
  ledger.accounts.push(account, other);
  const posting = new TransactionPosting({ ledger, id: null });
  const transaction = new Transaction({ ledger, id: null });
  transaction.account = account;
  transaction.postings.push(posting);
  ledger.transactionPostings.push(posting);
  ledger.transactions.push(transaction);
  const transfer = new Transfer({ ledger, id: null });
  transfer.fromAccount = other;
  transfer.toAccount = account;
  ledger.transfers.push(transfer);
  return { ledger, account, transaction, transfer, posting };
}

describe("deleteEntries", () => {
  it("restores what it deleted", () => {
    const { ledger, transaction, transfer, posting } = setup();
    const undo = deleteEntries(ledger, [transaction, transfer]);
    expect(ledger.transactions).toHaveLength(0);
    expect(ledger.transfers).toHaveLength(0);
    expect(ledger.transactionPostings).toHaveLength(0);
    undo();
    expect(ledger.transactions).toEqual([transaction]);
    expect(ledger.transfers).toEqual([transfer]);
    expect(ledger.transactionPostings).toEqual([posting]);
  });
});

describe("setCleared", () => {
  it("clears this account's side of a transfer and restores each status", () => {
    const { ledger, account, transaction, transfer } = setup();
    transaction.status = "cleared";
    const undo = setCleared(ledger, account, [transaction, transfer], true);
    expect(statusInAccount(transfer, account)).toBe("cleared");
    expect(transfer.fromStatus).toBe("open");
    undo();
    expect(transaction.status).toBe("cleared");
    expect(transfer.toStatus).toBe("open");
  });
});

describe("conversions", () => {
  it("turns a split outflow into one transfer, and undoes it", () => {
    const { ledger, account, transaction, posting } = setup();
    const other = ledger.accounts[1]!;
    const second = new TransactionPosting({ ledger, id: null });
    posting.amount = -300;
    second.amount = -200;
    transaction.postings.push(second);
    transaction.status = "cleared";
    ledger.transfers.length = 0;

    const { transfer, undo } = transactionToTransfer(ledger, account, transaction, other);
    expect(ledger.transactions).toHaveLength(0);
    expect(ledger.transfers).toEqual([transfer]);
    expect([transfer.fromAccount, transfer.toAccount, transfer.amount]).toEqual([
      account,
      other,
      500,
    ]);
    expect(transfer.fromStatus).toBe("cleared");

    undo();
    expect(ledger.transfers).toHaveLength(0);
    expect(ledger.transactions).toEqual([transaction]);
  });

  it("turns an incoming transfer into a positive transaction", () => {
    const { ledger, account, transfer } = setup();
    transfer.amount = 1000;
    const transaction = transferToTransaction(ledger, account, transfer);
    expect(ledger.transfers).toHaveLength(0);
    expect(transaction.account).toBe(account);
    expect(transaction.amount).toBe(1000);
  });

  it("gives a transaction in a tracking account no category", () => {
    const { ledger, account, transfer } = setup();
    account.type = "tracking";
    transfer.budget = new Budget({ ledger, id: null });
    const payee = new Payee({ ledger, id: null });
    ledger.payeeBudgetMap.set(payee.id, new Budget({ ledger, id: null }));
    const transaction = transferToTransaction(ledger, account, transfer, payee);
    expect(transaction.postings[0]!.budget).toBeNull();
  });

  it("gives a converted transfer the chosen payee and its last category", () => {
    const { ledger, account, transfer } = setup();
    const payee = new Payee({ ledger, id: null });
    const budget = new Budget({ ledger, id: null });
    ledger.payees.push(payee);
    ledger.payeeBudgetMap.set(payee.id, budget);
    const transaction = transferToTransaction(ledger, account, transfer, payee);
    expect(transaction.payee).toBe(payee);
    expect(transaction.postings[0]!.budget).toBe(budget);
  });
});
