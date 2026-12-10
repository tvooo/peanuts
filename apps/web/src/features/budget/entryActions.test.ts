import { describe, expect, it } from "vitest";
import { Payee } from "@/models/Payee";
import { TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import { addAccount, addEnvelope, addPayee, addTransaction, testLedger } from "@/models/testLedger";
import {
  deleteEntries,
  setCleared,
  statusInAccount,
  transactionToTransfer,
  transferToTransaction,
} from "./entryActions";

const DATE = new Date(2026, 11, 1);

async function setup() {
  const { ledger } = await testLedger();
  const account = addAccount(ledger, "Checking");
  const other = addAccount(ledger, "Savings");
  const transaction = addTransaction(ledger, account, { date: DATE, amount: 0 });
  const transfer = new Transfer({ ledger, id: null });
  transfer.date = DATE;
  transfer.fromAccount = other;
  transfer.toAccount = account;
  ledger.add(transfer);
  return { ledger, account, other, transaction, transfer };
}

describe("deleteEntries", () => {
  it("restores what it deleted", async () => {
    const { ledger, transaction, transfer } = await setup();
    const undo = deleteEntries(ledger, [transaction, transfer]);
    expect(ledger.transactions).toHaveLength(0);
    expect(ledger.transfers).toHaveLength(0);
    undo();
    expect(ledger.transactions).toEqual([transaction]);
    expect(ledger.transfers).toEqual([transfer]);
  });
});

describe("setCleared", () => {
  it("clears this account's side of a transfer and restores each status", async () => {
    const { ledger, account, transaction, transfer } = await setup();
    transaction.change((t) => {
      t.status = "cleared";
    });
    const undo = setCleared(ledger, account, [transaction, transfer], true);
    expect(statusInAccount(transfer, account)).toBe("cleared");
    expect(transfer.fromStatus).toBe("open");
    undo();
    expect(transaction.status).toBe("cleared");
    expect(transfer.toStatus).toBe("open");
  });
});

describe("conversions", () => {
  it("turns a split outflow into one transfer, and undoes it", async () => {
    const { ledger, account, other, transaction, transfer: existing } = await setup();
    ledger.remove(existing);
    transaction.change((t) => {
      const first = new TransactionPosting({ ledger });
      const second = new TransactionPosting({ ledger });
      first.amount = -300;
      second.amount = -200;
      t.postings = [first, second];
      t.status = "cleared";
    });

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

    // Converting again brings back the same transfer
    expect(transactionToTransfer(ledger, account, transaction, other).transfer.id).toBe(
      transfer.id
    );
  });

  it("turns an incoming transfer into a positive transaction", async () => {
    const { ledger, account, transfer } = await setup();
    transfer.change((t) => {
      t.amount = 1000;
    });
    const transaction = transferToTransaction(ledger, account, transfer);
    expect(ledger.transfers).toHaveLength(0);
    expect(ledger.transactions).toContain(transaction);
    expect(transaction.account).toBe(account);
    expect(transaction.amount).toBe(1000);
  });

  it("gives a transaction in a tracking account no category", async () => {
    const { ledger, transfer } = await setup();
    const tracking = addAccount(ledger, "Depot", "tracking");
    const groceries = addEnvelope(ledger, "Groceries");
    const payee = addPayee(ledger, "Bakery");
    addTransaction(ledger, tracking, { date: DATE, amount: -1, payee, budget: groceries });
    transfer.change((t) => {
      t.toAccount = tracking;
      t.budget = groceries;
    });
    const transaction = transferToTransaction(ledger, tracking, transfer, payee);
    expect(transaction.postings[0]!.budget).toBeNull();
  });

  it("gives a converted transfer the chosen payee and its last category", async () => {
    const { ledger, account, transfer } = await setup();
    const payee = addPayee(ledger, "Bakery");
    const budget = addEnvelope(ledger, "Groceries");
    addTransaction(ledger, account, { date: DATE, amount: -100, payee, budget });
    const transaction = transferToTransaction(ledger, account, transfer, payee);
    expect(transaction.payee).toBe(payee);
    expect(transaction.postings[0]!.budget).toBe(budget);
  });

  it("adds a new payee with the transaction", async () => {
    const { ledger, account, transfer } = await setup();
    const payee = new Payee({ ledger, id: null });
    payee.name = "Bakery";
    const transaction = transferToTransaction(ledger, account, transfer, payee);
    expect(ledger.payees).toContain(payee);
    expect(transaction.payee).toBe(payee);
  });
});
