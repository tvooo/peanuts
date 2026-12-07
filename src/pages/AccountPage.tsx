import { startOfToday } from "date-fns";
import { Archive, Eye, FileDown, Plus } from "lucide-react";
import { runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { notify } from "@/app/toast";
import { Currency } from "@/components/Currency";
import { FilterBar } from "@/components/FilterBar";
import { Figure, PageHeader, PageToolbar } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toggleArchived } from "@/features/budget/accountCommands";
import {
  deleteEntries,
  describeEntries,
  type Entry,
  transactionToTransfer,
  transferToTransaction,
} from "@/features/budget/entryActions";
import { TransactionsTable } from "@/features/budget/TransactionsTable";
import { transactionFilters } from "@/features/budget/transactionFilters";
import { ImportStatementModal } from "@/features/import/ImportStatementModal";
import { applyFilters, emptyFilterState } from "@/lib/filters";
import type { Payee } from "@/models/Payee";
import { Transaction, TransactionPosting } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import { PageLayout } from "@/PageLayout";
import { type ParsedStatement, parseStatementFile, StatementParseError } from "@/utils/import";
import { useLedger } from "@/utils/useLedger";

export const AccountPage = observer(function AccountPage() {
  const { ledger } = useLedger();
  const params = useParams();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [autoEditTransactionId, setAutoEditTransactionId] = useState<string | null>(null);
  const [lastUsedDate, setLastUsedDate] = useState<Date>(startOfToday());
  const [filters, setFilters] = useState(emptyFilterState);
  const [pendingImport, setPendingImport] = useState<{
    statement: ParsedStatement;
    fileName: string;
  } | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const currentAccount = ledger?.getAccount(params.accountName || "");

  const handleImportFile = useCallback(async (file: File) => {
    try {
      const statement = parseStatementFile(await file.arrayBuffer());
      setPendingImport({ statement, fileName: file.name });
    } catch (e) {
      const message =
        e instanceof StatementParseError ? e.message : "Could not read the statement file.";
      notify(`Import failed: ${message}`);
    }
  }, []);

  useEffect(() => {
    if (!ledger) {
      navigate("/");
      return;
    }

    if (!currentAccount) {
      navigate("/");
      return;
    }
  }, [ledger, currentAccount, navigate]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Clear selection and auto-edit state when account changes. TODO: Claude-generated issue, need to fix later
  useEffect(() => {
    setSelectedIds(new Set());
    setAutoEditTransactionId(null);
  }, [currentAccount]);

  const createNewTransaction = useCallback(
    (dateFromPrevious?: Date) => {
      if (!ledger || !currentAccount) return;

      // Update last used date if provided
      const dateToUse = dateFromPrevious ?? lastUsedDate;
      if (dateFromPrevious) {
        setLastUsedDate(dateFromPrevious);
      }

      let newTransactionId: string | null = null;
      runInAction(() => {
        const transactionPosting = new TransactionPosting({
          ledger: ledger,
          id: null,
        });
        transactionPosting.budget = null;
        transactionPosting.amount = 0;
        transactionPosting.note = "";
        ledger.transactionPostings.push(transactionPosting);

        const transaction = new Transaction({
          ledger: ledger,
          id: null,
        });
        transaction.account = currentAccount;
        transaction.postings.push(transactionPosting);
        transaction.date = dateToUse;
        transaction.payee = null;
        ledger.transactions.push(transaction);
        newTransactionId = transaction.id;
      });
      setAutoEditTransactionId(newTransactionId);
    },
    [ledger, currentAccount, lastUsedDate]
  );

  const handleCreateNewTransaction = useCallback(() => {
    createNewTransaction();
  }, [createNewTransaction]);

  if (!ledger || !currentAccount) {
    return null;
  }

  // Selection only ever applies to rows the filters show
  const visibleEntries = applyFilters(
    ledger.transactionsAndBalancesForAccount(currentAccount),
    transactionFilters(currentAccount),
    filters
  ).filter((item): item is Entry => item instanceof Transaction || item instanceof Transfer);
  const visibleSelected = visibleEntries.filter((entry) => selectedIds.has(entry.id));

  const handleSelectAll = () => {
    setSelectedIds(
      visibleSelected.length === visibleEntries.length
        ? new Set()
        : new Set(visibleEntries.map((entry) => entry.id))
    );
  };

  const removeEntries = (entries: Entry[]) => {
    const undo = deleteEntries(ledger, entries);
    setSelectedIds((prev) => new Set([...prev].filter((id) => !entries.some((e) => e.id === id))));
    notify(`Deleted ${describeEntries(entries)}`, undo);
  };

  const handleConvertTransactionToTransfer = (transaction: Transaction, otherId: string) => {
    const other = ledger.accounts.find((a) => a.id === otherId);
    if (!other) return;
    const wasSplit = transaction.isSplit;
    const { transfer, undo } = transactionToTransfer(ledger, currentAccount, transaction, other);
    // A transfer has one category at most: say so when a split's categories are dropped
    if (wasSplit) notify("Converted split to a transfer; its categories were dropped", undo);
    return transfer;
  };

  const handleConvertTransferToTransaction = (transfer: Transfer, payee: Payee | null) =>
    transferToTransaction(ledger, currentAccount, transfer, payee);

  const handleToggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <PageLayout>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: page-level drop target; the Import button is the accessible path */}
      <div
        className="flex flex-col h-full relative"
        onDragEnter={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          dragDepth.current++;
          setIsDraggingFile(true);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
        }}
        onDragLeave={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setIsDraggingFile(false);
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          dragDepth.current = 0;
          setIsDraggingFile(false);
          const file = e.dataTransfer.files[0];
          if (file) handleImportFile(file);
        }}
      >
        {isDraggingFile && (
          <div className="absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-selection bg-surface/80 pointer-events-none">
            <div className="flex items-center gap-2 text-selection-ink font-semibold">
              <FileDown size={20} />
              Drop bank statement to import
            </div>
          </div>
        )}
        <PageHeader
          title={currentAccount.name}
          badges={
            <>
              {currentAccount.type === "tracking" && (
                <Badge>
                  <Eye />
                  Tracking
                </Badge>
              )}
              {currentAccount.archived && (
                <Badge>
                  <Archive />
                  Archived
                </Badge>
              )}
              {currentAccount.uncategorizedTransactionCount > 0 && (
                <Badge tone="issue">
                  {currentAccount.uncategorizedTransactionCount} uncategorized
                </Badge>
              )}
            </>
          }
          actions={
            <>
              <Button onClick={() => toggleArchived(ledger, currentAccount)}>
                <Archive />
                {currentAccount.archived ? "Unarchive" : "Archive"}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleImportFile(file);
                  e.target.value = "";
                }}
              />
              <Button onClick={() => fileInputRef.current?.click()}>
                <FileDown />
                Import
              </Button>
              <Button variant="primary" onClick={handleCreateNewTransaction}>
                <Plus />
                New transaction
              </Button>
            </>
          }
        >
          <Figure label="Cleared">
            <Currency amount={currentAccount.clearedBalance} />
          </Figure>
          <Figure label="Uncleared">
            <Currency amount={currentAccount.unclearedBalance} />
          </Figure>
          <Figure label="Balance" className="font-bold">
            <Currency amount={currentAccount.currentBalance} />
          </Figure>
        </PageHeader>

        <PageToolbar>
          <FilterBar
            spec={transactionFilters(currentAccount)}
            state={filters}
            onChange={setFilters}
            placeholder="Search transactions…"
          />
          <div className="ml-auto flex items-center gap-2">
            {visibleSelected.length > 0 && (
              <>
                <span className="text-[13px] text-ink-muted">
                  {visibleSelected.length} selected
                </span>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => removeEntries(visibleSelected)}
                >
                  Delete
                </Button>
              </>
            )}
            <Button variant="ghost" size="sm" onClick={handleSelectAll}>
              Select all
            </Button>
          </div>
        </PageToolbar>

        <div className="min-h-0 flex-1">
          <TransactionsTable
            currentAccount={currentAccount}
            ledger={ledger}
            selectedIds={selectedIds}
            onToggleSelection={handleToggleSelection}
            onConvertTransactionToTransfer={handleConvertTransactionToTransfer}
            onConvertTransferToTransaction={handleConvertTransferToTransaction}
            autoEditTransactionId={autoEditTransactionId}
            onAutoEditProcessed={() => setAutoEditTransactionId(null)}
            onSelectionChange={setSelectedIds}
            onSelectAll={handleSelectAll}
            onDelete={removeEntries}
            onNewTransaction={handleCreateNewTransaction}
            onImportStatement={() => fileInputRef.current?.click()}
            onRequestNewTransaction={createNewTransaction}
            filters={filters}
          />
        </div>

        <ImportStatementModal
          account={currentAccount}
          statement={pendingImport?.statement ?? null}
          fileName={pendingImport?.fileName ?? ""}
          onClose={() => setPendingImport(null)}
        />
      </div>
    </PageLayout>
  );
});
