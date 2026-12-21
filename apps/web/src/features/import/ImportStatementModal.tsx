import { derivedId } from "@peanuts/sync";
import { ArrowLeftRight } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { Combobox, type ComboboxOption } from "@/components/Combobox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  accountOption,
  budgetOption,
  budgetOptions,
  type PayeeChoice,
  payeeOption,
  payeeOptions,
} from "@/features/budget/entryOptions";
import {
  addBudget,
  addPayee,
  isNewBudget,
  isNewPayee,
  newBudget,
  newPayee,
} from "@/features/budget/newEntries";
import type { Account } from "@/models/Account";
import type { Budget } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";
import { Payee } from "@/models/Payee";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import { formatCurrency, formatDate } from "@/utils/formatting";
import {
  type DuplicateMatch,
  findDuplicate,
  isAlreadyImported,
  normalizePayeeName,
  resolvePayee,
  suggestBudget,
} from "@/utils/import/matching";
import { FORMAT_LABELS, type ParsedStatement, type StatementRow } from "@/utils/import/types";
import { useLedger } from "@/utils/useLedger";

interface ReviewRow {
  row: StatementRow;
  include: boolean;
  /** Target of the row: either a payee, or another account (making it a transfer) */
  payee: Payee | null;
  transferAccount: Account | null;
  budget: Budget | null;
  duplicate: DuplicateMatch | null;
}

interface ImportStatementModalProps {
  account: Account;
  statement: ParsedStatement | null;
  fileName: string;
  onClose: () => void;
}

/**
 * Turn an all-caps/all-lowercase bank counterparty name into something
 * presentable as a payee name. Mixed-case names pass through untouched.
 */
export function cleanPayeeName(rawName: string): string {
  const trimmed = rawName.replace(/\s+/g, " ").trim();
  if (trimmed !== trimmed.toLowerCase() && trimmed !== trimmed.toUpperCase()) {
    return trimmed;
  }
  return trimmed.toLowerCase().replace(/(^|[\s\-.&/])\p{L}/gu, (c) => c.toUpperCase());
}

/** The row's target as a combobox value: an account (transfer) or a payee. */
function payeeCellValue(reviewRow: ReviewRow): ComboboxOption<PayeeChoice> | null {
  if (reviewRow.transferAccount) return accountOption(reviewRow.transferAccount);
  if (reviewRow.payee) return payeeOption(reviewRow.payee);
  return null;
}

function buildReviewRows(ledger: Ledger, account: Account, statement: ParsedStatement) {
  const claimed = new Set<string>();
  return statement.rows.map((row): ReviewRow => {
    const duplicate = findDuplicate(ledger, account, row, claimed);
    if (duplicate?.kind === "manual") {
      claimed.add(duplicate.transaction.id);
    } else if (duplicate?.kind === "manual-transfer") {
      claimed.add(duplicate.transfer.id);
    }
    const match = resolvePayee(ledger, row.rawPayee);
    const payee = match?.payee ?? null;
    // No history for the payee? Money coming in is almost always Inflow. Tracking accounts don't
    // use categories.
    const budget =
      account.type === "tracking"
        ? null
        : (suggestBudget(ledger, payee) ??
          (row.amount > 0 ? (ledger.getInflowBudget() ?? null) : null));
    return {
      row,
      include: !isAlreadyImported(duplicate),
      payee,
      transferAccount: null,
      budget,
      duplicate,
    };
  });
}

export const ImportStatementModal = observer(function ImportStatementModal({
  account,
  statement,
  fileName,
  onClose,
}: ImportStatementModalProps) {
  const { ledger } = useLedger();
  const [rows, setRows] = useState<ReviewRow[]>([]);

  useEffect(() => {
    if (ledger && statement) {
      setRows(buildReviewRows(ledger, account, statement));
    } else {
      setRows([]);
    }
  }, [ledger, account, statement]);

  const updateRow = (index: number, patch: Partial<ReviewRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  if (!ledger || !statement) return null;

  const budgetChoices = budgetOptions(ledger, { none: true });
  const payeeChoices = payeeOptions(ledger, account.id);

  const included = rows.filter((r) => r.include);
  const newCount = included.filter((r) => r.duplicate === null).length;
  const transferCount = included.filter((r) => r.duplicate === null && r.transferAccount).length;
  const matchedCount = included.filter(
    (r) => r.duplicate?.kind === "manual" || r.duplicate?.kind === "manual-transfer"
  ).length;
  const skippedCount = rows.length - included.length;
  const newPayeeCount = new Set(
    included
      .filter((r) => r.duplicate === null && !r.transferAccount)
      .map((r) =>
        r.payee
          ? isNewPayee(ledger, r.payee) && normalizePayeeName(r.payee.name)
          : r.row.rawPayee && normalizePayeeName(r.row.rawPayee)
      )
      .filter(Boolean)
  ).size;

  const handleImport = () => {
    ledger.act(() => {
      // Payees auto-created during this import, keyed by normalized raw name
      const createdPayees = new Map<string, Payee>();

      for (const reviewRow of rows) {
        if (!reviewRow.include) continue;
        const { row } = reviewRow;

        if (isAlreadyImported(reviewRow.duplicate)) continue;

        if (reviewRow.duplicate?.kind === "manual") {
          // Link the statement row to the manually entered transaction
          // instead of creating a second one.
          ledger.change(reviewRow.duplicate.transaction, (t) => {
            t.importId = row.importId;
            t.importPayee = row.rawPayee || null;
            t.status = "cleared";
          });
          continue;
        }

        if (reviewRow.duplicate?.kind === "manual-transfer") {
          // Same, for a transfer entered by hand: only this account's side of
          // it is on this statement.
          reviewRow.duplicate.transfer.markImported(account, row.importId);
          continue;
        }

        if (reviewRow.transferAccount) {
          const transfer = new Transfer({ ledger, id: null });
          transfer.date = row.date;
          transfer.amount = Math.abs(row.amount);
          transfer.note = row.memo;
          if (row.amount < 0) {
            transfer.fromAccount = account;
            transfer.toAccount = reviewRow.transferAccount;
          } else {
            transfer.fromAccount = reviewRow.transferAccount;
            transfer.toAccount = account;
          }
          // Only cross-type transfers move money in or out of the budget
          if (transfer.isCrossType) {
            transfer.budget = addBudget(ledger, reviewRow.budget);
          }
          transfer.markImported(account, row.importId);
          ledger.add(transfer);
          continue;
        }

        // A row makes one transaction, which stays deleted if it was deleted
        const id = derivedId("t", `import|${account.id}|${row.importId}`);
        if (ledger.hasRecord(id)) continue;

        let payee = addPayee(ledger, reviewRow.payee);
        if (!payee && row.rawPayee) {
          const key = normalizePayeeName(row.rawPayee);
          payee = createdPayees.get(key) ?? null;
          if (!payee) {
            payee = new Payee({ ledger, id: null });
            payee.name = cleanPayeeName(row.rawPayee);
            ledger.addPayee(payee);
            createdPayees.set(key, payee);
          }
        }
        // Remember the raw bank name so the next import matches directly
        if (
          payee &&
          row.rawPayee &&
          normalizePayeeName(payee.name) !== normalizePayeeName(row.rawPayee)
        ) {
          payee.addImportName(row.rawPayee);
        }

        const posting = new TransactionPosting({ ledger });
        posting.amount = row.amount;
        posting.note = row.memo;
        posting.budget = account.type === "tracking" ? null : addBudget(ledger, reviewRow.budget);

        const transaction = new Transaction({ ledger, id });
        transaction.account = account;
        transaction.date = row.date;
        transaction.payee = payee;
        transaction.status = "cleared";
        transaction.importId = row.importId;
        transaction.importPayee = row.rawPayee || null;
        transaction.postings = [posting];
        ledger.add(transaction);
      }
    });
    onClose();
  };

  return (
    <Dialog open={!!statement} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-6xl">
        <DialogHeader>
          <DialogTitle>Import transactions</DialogTitle>
          <DialogDescription>
            {fileName} · {FORMAT_LABELS[statement.format]} · {statement.rows.length} transactions
            into {account.name}
            {statement.accountIban ? ` (${statement.accountIban})` : ""}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="px-0 pb-0">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-y border-line bg-ground/50 text-left text-ink-muted">
                <th className="w-14 py-2 pr-2 pl-6">
                  <input
                    type="checkbox"
                    className="size-4 accent-selection"
                    checked={included.length === rows.length && rows.length > 0}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r) => ({
                          ...r,
                          include: r.duplicate?.kind === "imported" ? false : e.target.checked,
                        }))
                      )
                    }
                  />
                </th>
                <th className="w-28 py-2 pr-4 text-xs font-semibold uppercase tracking-wide">
                  Date
                </th>
                <th className="py-2 pr-4 text-xs font-semibold uppercase tracking-wide">
                  Statement
                </th>
                <th className="w-56 py-2 pr-4 text-xs font-semibold uppercase tracking-wide">
                  Payee
                </th>
                <th className="w-56 py-2 pr-4 text-xs font-semibold uppercase tracking-wide">
                  Category
                </th>
                <th className="w-32 py-2 pr-6 text-right text-xs font-semibold uppercase tracking-wide">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((reviewRow, index) => {
                const { row, duplicate } = reviewRow;
                const alreadyImported = isAlreadyImported(duplicate);
                const dimmed = alreadyImported || !reviewRow.include;
                const matchedManually =
                  duplicate?.kind === "manual" || duplicate?.kind === "manual-transfer";
                // Only money crossing between budget and tracking accounts, or transactions in a
                // budget account, carry a category
                const needsCategory = reviewRow.transferAccount
                  ? reviewRow.transferAccount.type !== account.type
                  : account.type === "budget";
                return (
                  <tr
                    key={row.importId}
                    className={`border-b border-line align-top ${dimmed ? "opacity-50" : ""}`}
                  >
                    <td className="py-2 pr-2 pl-6">
                      <input
                        type="checkbox"
                        className="size-4 accent-selection"
                        checked={reviewRow.include}
                        disabled={alreadyImported}
                        onChange={(e) => updateRow(index, { include: e.target.checked })}
                      />
                    </td>
                    <td className="py-2 pr-4 whitespace-nowrap tabular-nums">
                      {formatDate(row.date)}
                    </td>
                    <td className="py-2 pr-4">
                      <div className="font-medium">{row.rawPayee || "—"}</div>
                      {row.memo && (
                        <div className="text-xs text-ink-muted line-clamp-2" title={row.memo}>
                          {row.memo}
                        </div>
                      )}
                      {alreadyImported && (
                        <Badge className="mt-1">
                          Already imported
                          {duplicate?.kind === "imported-transfer" && " as a transfer"}
                        </Badge>
                      )}
                      {matchedManually && (
                        <Badge tone="issue" className="mt-1 whitespace-normal">
                          Matches existing{" "}
                          {duplicate?.kind === "manual-transfer" ? "transfer" : "entry"} — will be
                          marked cleared
                        </Badge>
                      )}
                    </td>
                    <td className="py-2 pr-4">
                      {duplicate === null && (
                        <Combobox
                          aria-label="Payee"
                          noun="payee"
                          options={payeeChoices}
                          value={payeeCellValue(reviewRow)}
                          isNew={isNewPayee(ledger, reviewRow.payee)}
                          onChange={(choice) => {
                            if (choice && "account" in choice) {
                              // Turn the row into a transfer to/from that account
                              updateRow(index, {
                                transferAccount: choice.account,
                                payee: null,
                                budget:
                                  choice.account.type === account.type ? null : reviewRow.budget,
                              });
                            } else {
                              const payee = choice?.payee ?? null;
                              updateRow(index, {
                                payee,
                                transferAccount: null,
                                // Refresh the category suggestion unless already set
                                budget:
                                  account.type === "tracking"
                                    ? null
                                    : (reviewRow.budget ?? suggestBudget(ledger, payee)),
                              });
                            }
                          }}
                          onCreate={(name) =>
                            updateRow(index, {
                              payee: newPayee(ledger, name),
                              transferAccount: null,
                            })
                          }
                          placeholder={
                            row.rawPayee ? `Create "${cleanPayeeName(row.rawPayee)}"` : "No payee"
                          }
                        />
                      )}
                    </td>
                    <td className="py-2 pr-4">
                      {duplicate === null && !needsCategory && reviewRow.transferAccount && (
                        <div className="flex items-center gap-1.5 h-9 text-ink-muted italic">
                          <ArrowLeftRight size={12} />
                          Transfer
                        </div>
                      )}
                      {duplicate === null && needsCategory && (
                        <Combobox
                          aria-label="Category"
                          noun="category"
                          options={budgetChoices}
                          value={reviewRow.budget ? budgetOption(reviewRow.budget) : null}
                          isNew={isNewBudget(ledger, reviewRow.budget)}
                          onChange={(choice) => {
                            if (choice !== "split") updateRow(index, { budget: choice });
                          }}
                          onCreate={(name) => updateRow(index, { budget: newBudget(ledger, name) })}
                          placeholder="No category"
                        />
                      )}
                    </td>
                    <td
                      className={`py-2 pr-6 text-right whitespace-nowrap amount tabular-nums ${
                        row.amount >= 0 ? "text-positive-ink" : ""
                      }`}
                    >
                      {formatCurrency(row.amount)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DialogBody>

        <DialogFooter>
          <div className="mr-auto text-sm text-ink-muted">
            {newCount} new
            {transferCount > 0 && <> ({transferCount} as transfers)</>}
            {matchedCount > 0 && <> · {matchedCount} matched to existing entries</>}
            {skippedCount > 0 && <> · {skippedCount} skipped</>}
            {newPayeeCount > 0 && <> · {newPayeeCount} new payees will be created</>}
          </div>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={handleImport} disabled={included.length === 0}>
            Import {included.length} transaction{included.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});
