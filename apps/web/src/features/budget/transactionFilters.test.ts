import { describe, expect, it } from "vitest";
import { applyFilters, setToggle } from "@/lib/filters";
import { Account } from "@/models/Account";
import { BalanceAssertion } from "@/models/BalanceAssertion";
import { Budget } from "@/models/Budget";
import { Ledger } from "@/models/Ledger";
import { Payee } from "@/models/Payee";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import { transactionFilters } from "./transactionFilters";

function setup() {
  const ledger = new Ledger();
  const checking = new Account({ ledger, id: null });
  checking.name = "Checking";
  const savings = new Account({ ledger, id: null });
  savings.name = "Savings";
  ledger.accounts.push(checking, savings);

  const payee = new Payee({ ledger, id: null });
  payee.name = "Bakery";
  ledger.payees.push(payee);

  const posting = new TransactionPosting({ ledger, id: null });
  posting.amount = -450;
  posting.note = "croissants";
  const cleared = new Transaction({ ledger, id: null });
  cleared.account = checking;
  cleared.payee = payee;
  cleared.postings.push(posting);
  cleared.status = "cleared";

  const open = new Transaction({ ledger, id: null });
  open.account = checking;
  open.payee = payee;

  const transfer = new Transfer({ ledger, id: null });
  transfer.fromAccount = checking;
  transfer.toAccount = savings;
  transfer.amount = 10000;
  transfer.fromStatus = "cleared";
  transfer.toStatus = "open";

  const assertion = new BalanceAssertion(new Date(), checking, 0);

  return { checking, savings, cleared, open, transfer, assertion };
}

describe("transactionFilters", () => {
  it("searches payee, notes, account names and formatted amounts", () => {
    const { checking, cleared, open, transfer, assertion } = setup();
    const spec = transactionFilters(checking);
    const rows = [cleared, open, transfer, assertion];
    const search = (query: string) =>
      applyFilters(rows, spec, { query, enabledToggles: new Set() });

    expect(search("bakery")).toEqual([cleared, open, assertion]);
    expect(search("croissant")).toEqual([cleared, assertion]);
    expect(search("savings")).toEqual([transfer, assertion]);
    expect(search("4,50")).toEqual([cleared, assertion]);
  });

  it("filters uncleared rows from the perspective of the current account", () => {
    const { checking, savings, cleared, open, transfer, assertion } = setup();
    const uncleared = setToggle({ query: "", enabledToggles: new Set() }, "uncleared", true);
    const rows = [cleared, open, transfer, assertion];

    expect(applyFilters(rows, transactionFilters(checking), uncleared)).toEqual([open, assertion]);
    expect(applyFilters(rows, transactionFilters(savings), uncleared)).toEqual([
      open,
      transfer,
      assertion,
    ]);
  });

  it("filters incomplete transactions and inflows/outflows", () => {
    const { checking, savings, cleared, open, transfer, assertion } = setup();
    const budget = new Budget({ ledger: checking.ledger!, id: null });
    cleared.postings[0]!.budget = budget;
    const rows = [cleared, open, transfer, assertion];
    const only = (id: string, account = checking) =>
      applyFilters(
        rows,
        transactionFilters(account),
        setToggle({ query: "", enabledToggles: new Set() }, id, true)
      );

    expect(only("incomplete")).toEqual([open, assertion]);
    expect(only("outflow")).toEqual([cleared, transfer, assertion]);
    expect(only("inflow")).toEqual([assertion]);
    expect(only("inflow", savings)).toEqual([transfer, assertion]);
  });
});
