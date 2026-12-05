import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { startOfDay } from "date-fns";
import { sortBy } from "lodash";
import { CheckCheck } from "lucide-react";
import { computed, runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import * as React from "react";
import { useCallback, useMemo, useRef, useState } from "react";
import { type Command, GROUPS, useCommands } from "@/app/commands";
import { HeaderCell } from "@/components/Table";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { applyFilters, emptyFilterState, type FilterState } from "@/lib/filters";
import { keyLabel } from "@/lib/keys";
import { cn } from "@/lib/utils";
import type { Account } from "@/models/Account";
import type { BalanceAssertion } from "@/models/BalanceAssertion";
import type { Ledger } from "@/models/Ledger";
import { RecurringTemplate } from "@/models/RecurringTemplate";
import { Transaction } from "@/models/Transaction";
import { Transfer } from "@/models/Transfer";
import { accountCommands } from "./accountCommands";
import { BalanceAssertionRow } from "./BalanceAssertionRow";
import type { Entry } from "./entryActions";
import { addNewEntries } from "./newEntries";
import { RecurringTemplateModal } from "./RecurringTemplateModal";
import { SplitTransactionFormRow } from "./SplitTransactionFormRow";
import { TransactionFormRow } from "./TransactionFormRow";
import { TransactionRow } from "./TransactionRow";
import { TransferFormRow } from "./TransferFormRow";
import { TransferRow } from "./TransferRow";
import { transactionFilters } from "./transactionFilters";

const ROW_HEIGHT = 44; // Approximate height of a normal row
const FORM_ROW_HEIGHT = 52; // Height of form rows (slightly taller)
const SPLIT_FORM_ROW_HEIGHT = 120; // Height of split transaction form

interface TransactionsTableProps {
  ledger: Ledger;
  currentAccount: Account;
  selectedIds: Set<string>;
  onToggleSelection?: (id: string) => void;
  onSelectionChange: (ids: Set<string>) => void;
  /** Selects every row the filters show */
  onSelectAll: () => void;
  onNewTransaction: () => void;
  onImportStatement: () => void;
  onConvertTransactionToTransfer?: (transaction: Transaction, accountId: string) => void;
  onConvertTransferToTransaction?: (transfer: Transfer) => void;
  /** ID of transaction to automatically enter edit mode for (e.g., newly created) */
  autoEditTransactionId?: string | null;
  /** ID of transfer to automatically enter edit mode for (e.g., newly created) */
  autoEditTransferId?: string | null;
  /** Called when auto-edit is processed so parent can clear the ID */
  onAutoEditProcessed?: () => void;
  /** Called after saving a new transaction to enable rapid entry. Receives the date from the saved item. */
  onRequestNewTransaction?: (lastDate: Date) => void;
  onDelete: (entries: Entry[]) => void;
  /** Filters applied to the rows; see `transactionFilters` for what is supported */
  filters?: FilterState;
}

// Discriminated union type for row data
type TableRow = Transaction | Transfer | BalanceAssertion;

function isTransaction(tr: TableRow): tr is Transaction {
  return tr instanceof Transaction;
}

function isTransfer(tr: TableRow): tr is Transfer {
  return tr instanceof Transfer;
}

// function isBalanceAssertion(tr: TableRow): tr is BalanceAssertion {
//   return !isTransaction(tr) && !isTransfer(tr);
// }

const columnHelper = createColumnHelper<TableRow>();

type EditingState =
  | { type: "transaction"; original: Transaction; draft: Transaction; isNew?: boolean }
  | { type: "transfer"; original: Transfer; draft: Transfer; isNew?: boolean };

function snapshot(item: Transaction | Transfer): string {
  return JSON.stringify(
    item instanceof Transaction
      ? [item.toJSON(), item.postings.map((p) => p.toJSON())]
      : item.toJSON()
  );
}

function isEdited({ original, draft }: EditingState): boolean {
  return snapshot(original) !== snapshot(draft);
}

/** Copies a draft to what it was cloned from, adding the payees and categories new in it */
function saveDraft(
  ledger: Ledger,
  original: Transaction | Transfer,
  draft: Transaction | Transfer
) {
  runInAction(() => {
    addNewEntries(ledger, draft);
    if (original instanceof Transaction && draft instanceof Transaction) original.copyFrom(draft);
    else if (original instanceof Transfer && draft instanceof Transfer) original.copyFrom(draft);
  });
}

function discardNew(ledger: Ledger, state: EditingState) {
  if (state.type === "transaction") ledger.deleteTransaction(state.original);
  else ledger.deleteTransfer(state.original);
}

export const TransactionsTable = observer(function TransactionsTable({
  currentAccount,
  ledger,
  selectedIds,
  onToggleSelection,
  onConvertTransactionToTransfer,
  onConvertTransferToTransaction,
  autoEditTransactionId,
  autoEditTransferId,
  onAutoEditProcessed,
  onDelete,
  onSelectionChange,
  onSelectAll,
  onNewTransaction,
  onImportStatement,
  onRequestNewTransaction,
  filters = emptyFilterState,
}: TransactionsTableProps) {
  // Expand/collapse state for split transactions
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // Draft editing state - tracks which original is being edited and its draft
  const [editingState, setEditingState] = useState<EditingState | null>(null);

  // Switches editing to another row, unless the open one has changes: Enter saves them, Escape
  // discards them. An unchanged new row is discarded. Returns whether it switched.
  const startEditing = useCallback(
    (next: EditingState): boolean => {
      if (editingState) {
        if (editingState.original === next.original) return true;
        if (isEdited(editingState)) return false;
        if (editingState.isNew) discardNew(ledger, editingState);
      }
      setExpandedIds((prev) => {
        const ids = new Set(prev);
        ids.delete(next.original.id);
        return ids;
      });
      setEditingState(next);
      return true;
    },
    [editingState, ledger]
  );
  const editingOriginal = editingState?.original ?? null;
  // Bumped to bring the row being edited into view again
  const [scrollRequest, setScrollRequest] = useState(0);

  // The keyboard cursor, and what the open context menu acts on
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [menuTargets, setMenuTargets] = useState<Entry[]>([]);

  // Opens a row for editing; while another row has changes, shows that one instead
  const edit = useCallback(
    (entry: Entry) => {
      setFocusedId(entry.id);
      const next: EditingState =
        entry instanceof Transaction
          ? { type: "transaction", original: entry, draft: entry.clone() }
          : { type: "transfer", original: entry, draft: entry.clone() };
      if (!startEditing(next)) setScrollRequest((n) => n + 1);
    },
    [startEditing]
  );

  // Recurring template modal state
  const [recurringTemplate, setRecurringTemplate] = useState<RecurringTemplate | null>(null);

  // Edit rows created by "New transaction" or a conversion. While the open row has changes, the
  // new row is dropped again and the open row shown.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per requested row
  React.useEffect(() => {
    const transaction = ledger.transactions.find((t) => t.id === autoEditTransactionId);
    const transfer = ledger.transfers.find((t) => t.id === autoEditTransferId);
    const next: EditingState | null = transaction
      ? { type: "transaction", original: transaction, draft: transaction.clone(), isNew: true }
      : transfer
        ? { type: "transfer", original: transfer, draft: transfer.clone(), isNew: true }
        : null;
    if (!next) return;
    onAutoEditProcessed?.();
    if (!startEditing(next)) {
      discardNew(ledger, next);
      setScrollRequest((n) => n + 1);
    }
  }, [autoEditTransactionId, autoEditTransferId]);

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  // The row being edited stays visible, whatever the filters
  const filterSpec = useMemo(() => {
    const spec = transactionFilters(currentAccount);
    return {
      ...spec,
      alwaysInclude: (row: TableRow) => row === editingOriginal || !!spec.alwaysInclude?.(row),
    };
  }, [currentAccount, editingOriginal]);

  // A MobX computed keeps the sorted, filtered list cached until an observable it read changes,
  // so edits (date, cleared status, ...) re-sort and re-filter without extra dependency tracking.
  const filteredRows = useMemo(
    () =>
      computed(() =>
        applyFilters(
          sortBy(ledger.transactionsAndBalancesForAccount(currentAccount), "date").reverse(),
          filterSpec,
          filters
        )
      ),
    [ledger, currentAccount, filterSpec, filters]
  );
  const data = filteredRows.get();

  // Define columns - we'll use custom row rendering, so columns are mainly for structure
  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "checkbox",
        header: () => null,
        cell: () => null,
      }),
      columnHelper.display({
        id: "date",
        header: () => <HeaderCell>Date</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "payee",
        header: () => <HeaderCell>Payee</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "budget",
        header: () => <HeaderCell>Budget</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "note",
        header: () => <HeaderCell>Note</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "out",
        header: () => <HeaderCell alignRight>Out</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "in",
        header: () => <HeaderCell alignRight>In</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "cleared",
        header: () => (
          <HeaderCell className="text-center">
            <CheckCheck width={20} className="inline-block" />
          </HeaderCell>
        ),
        cell: () => null,
      }),
    ],
    []
  );

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    // Prevent infinite loop - don't auto-reset state when data array reference changes
    autoResetAll: false,
  });

  const rows = table.getRowModel().rows;

  // Scroll container ref for virtualization
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Estimate row height based on editing state
  const estimateSize = useCallback(
    (index: number) => {
      const row = rows[index];
      if (!row) return ROW_HEIGHT;

      const rowData = row.original;

      // Check if this row is being edited
      if (isTransaction(rowData)) {
        if (editingState?.type === "transaction" && editingState.original === rowData) {
          return editingState.draft.isSplit ? SPLIT_FORM_ROW_HEIGHT : FORM_ROW_HEIGHT;
        }
        // Expanded split transactions are taller
        if (rowData.isSplit && expandedIds.has(rowData.id)) {
          return ROW_HEIGHT + rowData.postings.length * 32;
        }
      } else if (isTransfer(rowData)) {
        if (editingState?.type === "transfer" && editingState.original === rowData) {
          return FORM_ROW_HEIGHT;
        }
      }

      return ROW_HEIGHT;
    },
    [rows, editingState, expandedIds]
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize,
    overscan: 10, // Render 10 extra rows above/below viewport
  });

  // Render a single row based on its data type and editing state
  const renderRow = useCallback(
    (row: (typeof rows)[0]) => {
      const rowData = row.original;

      // Use existing row components for rendering
      if (isTransaction(rowData)) {
        // Check if this transaction is being edited
        if (editingState?.type === "transaction" && editingState.original === rowData) {
          const draft = editingState.draft;
          // Use SplitTransactionFormRow for split transactions, TransactionFormRow for regular
          if (draft.isSplit) {
            return (
              <SplitTransactionFormRow
                transaction={draft}
                key={row.id}
                onSave={() => {
                  // Copy draft back to original
                  saveDraft(ledger, rowData, draft);
                  // Update payee -> budget mapping
                  ledger.updatePayeeBudget(rowData);
                  const wasNew = editingState.isNew;
                  const savedDate = draft.date;
                  setEditingState(null);
                  // If this was a new transaction, create another for rapid entry
                  if (wasNew && savedDate) {
                    onRequestNewTransaction?.(savedDate);
                  }
                }}
                onCancel={() => {
                  // If this is a new transaction, delete it from the ledger
                  if (editingState.isNew) {
                    ledger.deleteTransaction(rowData);
                  }
                  // Discard draft
                  setEditingState(null);
                }}
                onConvertToTransfer={(accountId) => {
                  // Copy draft to original first, then convert
                  saveDraft(ledger, rowData, draft);
                  setEditingState(null);
                  onConvertTransactionToTransfer?.(rowData, accountId);
                }}
              />
            );
          } else {
            return (
              <TransactionFormRow
                transaction={draft}
                key={row.id}
                onSave={() => {
                  // Copy draft back to original
                  saveDraft(ledger, rowData, draft);
                  // Update payee -> budget mapping
                  ledger.updatePayeeBudget(rowData);
                  const wasNew = editingState.isNew;
                  const savedDate = draft.date;
                  setEditingState(null);
                  // If this was a new transaction, create another for rapid entry
                  if (wasNew && savedDate) {
                    onRequestNewTransaction?.(savedDate);
                  }
                }}
                onCancel={() => {
                  // If this is a new transaction, delete it from the ledger
                  if (editingState.isNew) {
                    ledger.deleteTransaction(rowData);
                  }
                  // Discard draft
                  setEditingState(null);
                }}
                onConvertToTransfer={(accountId) => {
                  // Copy draft to original first, then convert
                  saveDraft(ledger, rowData, draft);
                  setEditingState(null);
                  onConvertTransactionToTransfer?.(rowData, accountId);
                }}
              />
            );
          }
        }
        return (
          <TransactionRow
            transaction={rowData}
            key={row.id}
            isFocused={focusedId === rowData.id}
            onClick={() => edit(rowData)}
            selectedIds={selectedIds}
            onToggleSelection={onToggleSelection}
            isExpanded={expandedIds.has(rowData.id)}
            onToggleExpand={handleToggleExpand}
          />
        );
      } else if (isTransfer(rowData)) {
        // Check if this transfer is being edited
        if (editingState?.type === "transfer" && editingState.original === rowData) {
          const draft = editingState.draft;
          return (
            <TransferFormRow
              transfer={draft}
              currentAccountId={currentAccount.id}
              key={row.id}
              onSave={() => {
                // Copy draft back to original
                saveDraft(ledger, rowData, draft);
                const wasNew = editingState.isNew;
                const savedDate = draft.date;
                setEditingState(null);
                // If this was a new transfer, create a new transaction for rapid entry
                if (wasNew && savedDate) {
                  onRequestNewTransaction?.(savedDate);
                }
              }}
              onCancel={() => {
                // If this is a new transfer, delete it from the ledger
                if (editingState.isNew) {
                  ledger.deleteTransfer(rowData);
                }
                // Discard draft
                setEditingState(null);
              }}
              onConvertToTransaction={() => {
                // Copy draft to original first, then convert
                saveDraft(ledger, rowData, draft);
                setEditingState(null);
                onConvertTransferToTransaction?.(rowData);
              }}
            />
          );
        }
        const isInbound = rowData.toAccount?.id === currentAccount.id;
        return (
          <TransferRow
            transfer={rowData}
            isInbound={isInbound}
            key={row.id}
            isFocused={focusedId === rowData.id}
            onClick={() => edit(rowData)}
            selectedIds={selectedIds}
            onToggleSelection={onToggleSelection}
          />
        );
      } else {
        return <BalanceAssertionRow transaction={rowData} key={row.id} />;
      }
    },
    [
      editingState,
      expandedIds,
      selectedIds,
      ledger,
      currentAccount.id,
      onToggleSelection,
      onConvertTransactionToTransfer,
      onConvertTransferToTransaction,
      onRequestNewTransaction,
      handleToggleExpand,
      focusedId,
      edit,
    ]
  );

  // Bring the row being edited into view, e.g. a new one sorted off-screen
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when editing moves or on request
  React.useEffect(() => {
    const index = rows.findIndex((row) => row.original === editingOriginal);
    if (index !== -1) virtualizer.scrollToIndex(index, { align: "auto" });
  }, [editingOriginal, scrollRequest]);

  const virtualItems = virtualizer.getVirtualItems();
  const lastVirtualItem = virtualItems[virtualItems.length - 1];

  const createRecurringTemplate = (txn: Transaction) => {
    const template = new RecurringTemplate({ ledger, id: null });
    template.account = txn.account;
    template.payee = txn.payee;
    template.budget = txn.postings[0]?.budget ?? null;
    template.amount = txn.postings.reduce((sum, p) => sum + p.amount, 0);
    template.note = txn.postings[0]?.note ?? "";
    template.startDate = startOfDay(new Date());

    // Monthly rrule using the transaction's day-of-month
    const day = txn.date?.getDate() ?? 1;
    template.rruleString = `FREQ=MONTHLY;BYMONTHDAY=${day}`;
    // lastGeneratedDate stays null; the next occurrence is generated going forward.

    setRecurringTemplate(template);
  };

  // Commands: for the selection or, without one, the focused row
  const entries = rows
    .map((row) => row.original)
    .filter((r): r is Entry => r instanceof Transaction || r instanceof Transfer);
  const selectedEntries = entries.filter((entry) => selectedIds.has(entry.id));
  const focused = entries.find((entry) => entry.id === focusedId) ?? null;

  const moveFocus = (delta: number, extend: boolean) => {
    if (entries.length === 0) return;
    const index = focused ? entries.indexOf(focused) : -1;
    const next =
      index === -1
        ? entries[delta > 0 ? 0 : entries.length - 1]!
        : entries[Math.min(Math.max(index + delta, 0), entries.length - 1)]!;
    setFocusedId(next.id);
    if (extend)
      onSelectionChange(new Set([...selectedIds, ...(focused ? [focused.id] : []), next.id]));
    virtualizer.scrollToIndex(
      rows.findIndex((row) => row.original === next),
      { align: "auto" }
    );
  };

  const commandsFor = (targets: Entry[]): Command[] =>
    accountCommands({
      ledger,
      account: currentAccount,
      targets,
      editing: !!editingState,
      hasSelection: selectedEntries.length > 0,
      edit,
      remove: onDelete,
      createRecurring: createRecurringTemplate,
      newTransaction: onNewTransaction,
      importStatement: onImportStatement,
      selectAll: onSelectAll,
      clearSelection: () => onSelectionChange(new Set()),
    });

  const navigation: Command[] = editingState
    ? []
    : [
        { id: "next", label: "Next row", keys: ["arrowdown", "j"], run: () => moveFocus(1, false) },
        {
          id: "previous",
          label: "Previous row",
          keys: ["arrowup", "k"],
          run: () => moveFocus(-1, false),
        },
        {
          id: "extend-down",
          label: "Extend selection down",
          keys: ["shift+arrowdown", "shift+j"],
          run: () => moveFocus(1, true),
        },
        {
          id: "extend-up",
          label: "Extend selection up",
          keys: ["shift+arrowup", "shift+k"],
          run: () => moveFocus(-1, true),
        },
        ...(focused
          ? [
              {
                id: "toggle-selection",
                label: "Toggle selection",
                keys: ["x", " "],
                run: () => onToggleSelection?.(focused.id),
              },
            ]
          : []),
        ...(focused && selectedEntries.length === 0
          ? [
              {
                id: "clear-focus",
                label: "Clear focus",
                keys: ["escape"],
                run: () => setFocusedId(null),
              },
            ]
          : []),
      ].map((command) => ({ ...command, group: "select" as const, hidden: true }));

  useCommands([
    ...commandsFor(selectedEntries.length > 0 ? selectedEntries : focused ? [focused] : []),
    ...navigation,
  ]);

  // Right-clicking a selected row acts on the selection, another row on just that one,
  // empty space on the selection (or nothing)
  const handleContextMenu = (e: React.MouseEvent) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-entry-id]")?.dataset.entryId;
    const entry = entries.find((x) => x.id === id);
    if (entry) setFocusedId(entry.id);
    setMenuTargets(entry && !selectedIds.has(entry.id) ? [entry] : selectedEntries);
  };
  const menuGroups = GROUPS.map((group) =>
    commandsFor(menuTargets).filter((c) => c.group === group && !c.hidden)
  ).filter((group) => group.length > 0);

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: picks the context menu's targets; the menu's commands are on the keyboard and in the palette too */}
          <div
            ref={scrollContainerRef}
            className="h-full overflow-auto bg-card"
            style={{ contain: "strict" }}
            onContextMenu={handleContextMenu}
          >
            <table className="w-full table-fixed">
              {/* Column widths: checkbox, date, payee (flex), budget, note (flex), out, in, status */}
              <colgroup>
                <col style={{ width: "64px" }} />
                <col style={{ width: "110px" }} />
                <col />
                <col style={{ width: "150px" }} />
                <col />
                <col style={{ width: "100px" }} />
                <col style={{ width: "100px" }} />
                <col style={{ width: "50px" }} />
              </colgroup>
              <thead className="sticky top-0 bg-card z-10">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id} className="border-b border-stone-300">
                    {headerGroup.headers.map((header) => {
                      const headerClasses =
                        header.id === "checkbox"
                          ? "p-1 pl-8"
                          : header.id === "cleared"
                            ? "pr-2"
                            : "px-3 pr-2";
                      return (
                        <th key={header.id} className={headerClasses}>
                          {header.isPlaceholder
                            ? null
                            : flexRender(header.column.columnDef.header, header.getContext())}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {/* Top spacer row */}
                {virtualItems[0]?.start > 0 && (
                  <tr style={{ height: virtualItems[0].start }}>
                    <td colSpan={8} />
                  </tr>
                )}

                {/* Visible rows */}
                {virtualItems.map((virtualRow) => {
                  const row = rows[virtualRow.index];
                  return renderRow(row);
                })}

                {/* Bottom spacer row */}
                {lastVirtualItem && virtualizer.getTotalSize() - lastVirtualItem.end > 0 && (
                  <tr style={{ height: virtualizer.getTotalSize() - lastVirtualItem.end }}>
                    <td colSpan={8} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </ContextMenuTrigger>
        {menuGroups.length > 0 && (
          <ContextMenuContent className="min-w-56">
            {menuGroups.map((group, i) => (
              <React.Fragment key={group[0]!.id}>
                {i > 0 && <ContextMenuSeparator />}
                {group.map((command) => (
                  <ContextMenuItem
                    key={command.id}
                    className={cn(command.destructive && "text-destructive focus:text-destructive")}
                    onSelect={command.run}
                  >
                    {command.icon && <command.icon />}
                    <span className="flex-1 pr-6">{command.label}</span>
                    {command.keys?.[0] && (
                      <span className="text-muted-foreground text-xs">
                        {keyLabel(command.keys[0])}
                      </span>
                    )}
                  </ContextMenuItem>
                ))}
              </React.Fragment>
            ))}
          </ContextMenuContent>
        )}
      </ContextMenu>
      <RecurringTemplateModal template={recurringTemplate} onOpenChange={setRecurringTemplate} />
    </>
  );
});
