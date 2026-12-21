import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowDownUp, ArrowUp } from "lucide-react";
import { observer } from "mobx-react-lite";
import { Fragment, useCallback, useMemo, useState } from "react";
import { AmountCell, HeaderCell } from "@/components/Table";
import { Button } from "@/components/ui/button";
import type { Ledger } from "@/models/Ledger";
import type { RecurringTemplate } from "@/models/RecurringTemplate";
import { formatCurrency, formatDate } from "@/utils/formatting";
import { RecurringTemplateModal } from "./RecurringTemplateModal";

interface RecurringTransactionsTableProps {
  ledger: Ledger;
  groupBy: GroupBy;
  sortOrder: SortOrder;
  recurrenceFilter: RecurrenceFilter;
  categoryFilter: string;
  onSortChange: () => void;
}

export type GroupBy = "recurrence" | "category" | "account" | "flow";
export type SortOrder = "asc" | "desc" | "none";
export type RecurrenceFilter = "all" | "daily" | "weekly" | "biweekly" | "monthly" | "yearly";

type RecurringRow = RecurringTemplate;

const columnHelper = createColumnHelper<RecurringRow>();

export const RecurringTransactionsTable = observer(function RecurringTransactionsTable({
  ledger,
  groupBy,
  sortOrder,
  recurrenceFilter,
  categoryFilter,
  onSortChange,
}: RecurringTransactionsTableProps) {
  const [editingTemplate, setEditingTemplate] = useState<RecurringTemplate | null>(null);

  // Filter and sort templates
  let filteredTemplates = [...ledger.recurringTemplates];

  if (recurrenceFilter !== "all") {
    filteredTemplates = filteredTemplates.filter((template) => {
      const type = template.recurrence.toLowerCase();
      return type === recurrenceFilter;
    });
  }

  if (categoryFilter !== "all") {
    filteredTemplates = filteredTemplates.filter(
      (template) => template.budget?.id === categoryFilter
    );
  }

  // Sort by monthly amount
  if (sortOrder !== "none") {
    filteredTemplates.sort((a, b) => {
      const amountA = Math.abs(a.monthlyAmount);
      const amountB = Math.abs(b.monthlyAmount);
      return sortOrder === "asc" ? amountA - amountB : amountB - amountA;
    });
  }

  // Group templates
  const groupedTemplates = new Map<string, RecurringTemplate[]>();

  if (groupBy === "recurrence") {
    // Group by recurrence type
    filteredTemplates.forEach((template) => {
      const type = template.recurrence;
      if (!groupedTemplates.has(type)) {
        groupedTemplates.set(type, []);
      }
      groupedTemplates.get(type)!.push(template);
    });
  } else if (groupBy === "category") {
    // Group by category/budget
    filteredTemplates.forEach((template) => {
      const categoryName = template.budget?.name || "Uncategorized";
      if (!groupedTemplates.has(categoryName)) {
        groupedTemplates.set(categoryName, []);
      }
      groupedTemplates.get(categoryName)!.push(template);
    });
  } else if (groupBy === "account") {
    // Group by bank account
    filteredTemplates.forEach((template) => {
      const accountName = template.account?.name || "No account";
      if (!groupedTemplates.has(accountName)) {
        groupedTemplates.set(accountName, []);
      }
      groupedTemplates.get(accountName)!.push(template);
    });
  } else {
    // Group by inflow/outflow
    filteredTemplates.forEach((template) => {
      const flowType = template.amount >= 0 ? "Inflow" : "Outflow";
      if (!groupedTemplates.has(flowType)) {
        groupedTemplates.set(flowType, []);
      }
      groupedTemplates.get(flowType)!.push(template);
    });
  }

  // Sort groups in a sensible order
  const sortedGroupKeys = Array.from(groupedTemplates.keys()).sort((a, b) => {
    if (groupBy === "recurrence") {
      const order = ["Daily", "Weekly", "Biweekly", "Monthly", "Yearly", "Other"];
      return order.indexOf(a) - order.indexOf(b);
    } else if (groupBy === "flow") {
      // Inflow first, then Outflow
      return a === "Inflow" ? -1 : 1;
    } else {
      if (a === "Uncategorized" || a === "No account") return 1;
      if (b === "Uncategorized" || b === "No account") return -1;
      return a.localeCompare(b);
    }
  });

  const getSortIcon = useCallback(() => {
    if (sortOrder === "none") return <ArrowDownUp className="w-4 h-4" />;
    if (sortOrder === "asc") return <ArrowUp className="w-4 h-4" />;
    return <ArrowDown className="w-4 h-4" />;
  }, [sortOrder]);

  // Use filteredTemplates as table data
  const data = filteredTemplates;

  // Define columns
  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "payee",
        header: () => <HeaderCell>Payee</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "account",
        header: () => <HeaderCell>Account</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "category",
        header: () => <HeaderCell>Category</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "schedule",
        header: () => <HeaderCell>Schedule</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "amount",
        header: () => <HeaderCell alignRight>Amount</HeaderCell>,
        cell: () => null,
      }),
      columnHelper.display({
        id: "monthlyAvg",
        header: () => (
          <HeaderCell alignRight>
            <button
              type="button"
              onClick={onSortChange}
              className="ml-auto flex items-center gap-1 uppercase hover:text-ink"
            >
              Monthly avg {getSortIcon()}
            </button>
          </HeaderCell>
        ),
        cell: () => null,
      }),
      columnHelper.display({
        id: "nextDate",
        header: () => <HeaderCell>Next date</HeaderCell>,
        cell: () => null,
      }),
    ],
    [onSortChange, getSortIcon]
  );

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    autoResetAll: false,
  });

  return (
    <>
      <table className="table w-full">
        <thead className="sticky top-0 bg-surface z-10">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id} className="border-b border-line bg-ground/50">
              {headerGroup.headers.map((header) => {
                const headerClasses =
                  header.id === "payee"
                    ? "px-3 pl-8 pr-2"
                    : header.id === "nextDate"
                      ? "pr-2 px-3"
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
          {/* Render templates grouped by the selected grouping */}
          {sortedGroupKeys.length === 0 ? (
            <tr>
              <td colSpan={7} className="text-center py-12 text-ink-muted">
                <p>No recurring transactions found</p>
              </td>
            </tr>
          ) : (
            sortedGroupKeys.map((groupKey) => {
              const groupTemplates = groupedTemplates.get(groupKey)!;
              const groupMonthlyTotal = Math.abs(
                groupTemplates.reduce((sum, template) => {
                  return sum + template.monthlyAmount;
                }, 0)
              );

              return (
                <Fragment key={groupKey}>
                  <tr className="border-b border-line bg-ground/50">
                    <td colSpan={7} className="">
                      <div className="py-2 px-3 pl-8 pr-2 text-sm font-semibold flex justify-between items-center">
                        <span>{groupKey}</span>
                        <span className="amount tabular-nums text-ink-muted">
                          {formatCurrency(groupMonthlyTotal)}/month
                        </span>
                      </div>
                    </td>
                  </tr>
                  {groupTemplates.map((template) => (
                    <tr
                      key={template.id}
                      className="hover:bg-subtle border-b border-line group cursor-pointer"
                      onClick={() => setEditingTemplate(template)}
                    >
                      <td className="py-2 px-3 pl-8 pr-2 text-sm align-middle">
                        <div className="flex items-center">
                          {template.payee?.name || "No payee"}
                          <Button
                            className="opacity-0 group-hover:opacity-100 py-0 h-auto"
                            variant="ghost"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingTemplate(template);
                            }}
                          >
                            Edit
                          </Button>
                        </div>
                      </td>
                      <td className="py-2 px-3 pr-2 text-sm align-middle">
                        {template.account?.name || "-"}
                      </td>
                      <td className="py-2 px-3 pr-2 text-sm align-middle">
                        {template.budget?.name || "-"}
                      </td>
                      <td className="py-2 px-3 pr-2 text-sm align-middle">
                        <span className="text-ink-muted">{template.scheduleDescription}</span>
                      </td>
                      <td className="py-2 px-3 pr-2 text-sm">
                        <AmountCell amount={template.amount} />
                      </td>
                      <td className="py-2 px-3 pr-2 text-sm">
                        <AmountCell amount={template.monthlyAmount} />
                      </td>
                      <td className="py-2 pr-2 px-3 text-sm align-middle">
                        <span className="text-ink-muted tabular-nums">
                          {template.nextOccurrence ? formatDate(template.nextOccurrence) : "—"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </Fragment>
              );
            })
          )}
        </tbody>
      </table>
      <RecurringTemplateModal template={editingTemplate} onOpenChange={setEditingTemplate} />
    </>
  );
});
