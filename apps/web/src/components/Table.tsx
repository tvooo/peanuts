/** biome-ignore-all lint/a11y/noStaticElementInteractions: TODO: fix later */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: TODO: fix later */

import { Check, CheckCheck, Circle, Repeat, X } from "lucide-react";
import { twJoin } from "tailwind-merge";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatCurrencyInput, formatDate } from "@/utils/formatting";
import type { Amount } from "@/utils/types";

/**
 * Shared row styling constants
 */
export const rowStyles = {
  cellBase: "py-2 px-3 pr-2 text-sm",
  displayRow: "border-b border-line hover:bg-subtle",
  /** Rows being edited; multi-row forms put border-t-2 / border-b-2 on their outer rows */
  formRow: "border-selection bg-selection-soft/40",
  futureRow: "text-ink-faint",
  missingCategory: "bg-issue-soft hover:bg-issue-soft/70",
  selectedRow: "bg-selection-soft hover:bg-selection-soft",
  focusedRow: "outline-2 -outline-offset-2 outline-selection",
};

/**
 * Single-cell amount display (for Budget table and other single-value displays)
 */
export function AmountCell({
  amount,
  highlightNegativeAmount,
  highlightPositiveAmount,
  chip,
}: {
  amount: Amount;
  highlightNegativeAmount?: boolean;
  highlightPositiveAmount?: boolean;
  chip?: boolean;
}) {
  return (
    <div className="text-right px-3">
      <span
        className={twJoin(
          "text-right self-end text-sm amount tabular-nums",
          highlightNegativeAmount && amount < 0 && "text-negative-ink",
          highlightPositiveAmount && amount > 0 && "text-positive-ink",
          amount === 0 && "text-ink-faint",
          chip && "rounded-full px-2 py-0.5 font-semibold",
          chip && amount < 0 && highlightNegativeAmount && "bg-negative-soft",
          chip && amount > 0 && highlightPositiveAmount && "bg-positive-soft",
          chip &&
            (amount === 0 ||
              (!highlightNegativeAmount && amount < 0) ||
              (!highlightPositiveAmount && amount > 0)) &&
            "bg-subtle"
        )}
      >
        {formatCurrency(amount)}
      </span>
    </div>
  );
}

/**
 * Two-cell amount display for transactions table (Out and In columns)
 */
export function OutInAmountCells({
  amount,
  highlightPositiveAmount,
  className,
  onClick,
}: {
  amount: Amount;
  highlightPositiveAmount?: boolean;
  className?: string;
  onClick?: (e: React.MouseEvent) => void;
}) {
  const outAmount = amount < 0 ? Math.abs(amount) : 0;
  const inAmount = amount > 0 ? amount : 0;

  return (
    <>
      <td className={twJoin("py-2 pr-2", className)} onClick={onClick}>
        <div className="text-right px-3">
          <span className="text-right self-end text-sm amount tabular-nums">
            {outAmount > 0 ? formatCurrencyInput(outAmount) : ""}
          </span>
        </div>
      </td>
      <td className={twJoin("py-2 pr-2", className)} onClick={onClick}>
        <div className="text-right px-3">
          <span
            className={twJoin(
              "text-right self-end text-sm amount tabular-nums",
              highlightPositiveAmount && inAmount > 0 && "text-positive-ink"
            )}
          >
            {inAmount > 0 ? formatCurrencyInput(inAmount) : ""}
          </span>
        </div>
      </td>
    </>
  );
}

interface HeaderCellProps extends React.ComponentProps<"div"> {
  alignRight?: boolean;
}

export const HeaderCell = ({ alignRight, ...props }: HeaderCellProps) => (
  <div
    className={twJoin(
      "py-1 text-xs font-semibold uppercase tracking-wide text-ink-muted",
      alignRight ? "text-right" : "text-left"
    )}
    {...props}
  />
);

interface BudgetCellProps extends React.ComponentProps<"div"> {
  isInflow?: boolean;
}

export const BudgetCell = ({ children, isInflow, ...props }: BudgetCellProps) => (
  <div
    className={twJoin("inline-flex items-center", isInflow && "font-semibold text-positive-ink")}
    {...props}
  >
    {children}
  </div>
);

export const Cell = (props: React.ComponentProps<"div">) => (
  <div className="px-2 py-1" {...props} />
);

/**
 * Status toggle button cell for transactions and transfers
 */
interface StatusToggleCellProps {
  status: "open" | "cleared";
  onToggle: () => void;
  onClick?: (e: React.MouseEvent) => void;
}

export function StatusToggleCell({ status, onToggle, onClick }: StatusToggleCellProps) {
  return (
    <td className="pr-6 text-center" onClick={onClick}>
      <button
        type="button"
        className="inline-flex size-6 cursor-pointer items-center justify-center rounded-sm text-ink-faint hover:bg-line hover:text-ink"
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        {status === "cleared" ? (
          <CheckCheck width={16} className="inline-block text-positive" />
        ) : (
          <Circle size={13} strokeWidth={1.75} className="inline-block" />
        )}
      </button>
    </td>
  );
}

/**
 * Selection checkbox cell for row selection
 */
interface SelectionCheckboxCellProps {
  id: string;
  selectedIds?: Set<string>;
  onToggleSelection?: (id: string) => void;
  onClick?: (e: React.MouseEvent) => void;
  className?: string;
}

export function SelectionCheckboxCell({
  id,
  selectedIds,
  onToggleSelection,
  onClick,
  className,
}: SelectionCheckboxCellProps) {
  return (
    <td className={twJoin("p-1 pl-8 align-middle", className)} onClick={onClick}>
      <input
        type="checkbox"
        className="size-4 accent-selection"
        checked={selectedIds?.has(id) || false}
        onChange={() => onToggleSelection?.(id)}
        onClick={(e) => e.stopPropagation()}
      />
    </td>
  );
}

/**
 * Date cell with optional recurring icon
 */
interface DateCellProps {
  date: Date;
  recurringTemplateId?: string | null;
  onClick?: (e: React.MouseEvent) => void;
  className?: string;
}

export function DateCell({ date, recurringTemplateId, onClick, className }: DateCellProps) {
  return (
    <td className={twJoin("tabular-nums", rowStyles.cellBase, className)} onClick={onClick}>
      <span className="inline-flex items-center gap-1.5">
        {formatDate(date)}
        {recurringTemplateId && (
          <span title="Created from recurring template">
            <Repeat size={12} className="text-ink-faint" />
          </span>
        )}
      </span>
    </td>
  );
}

/**
 * Save/Cancel button group for form rows
 */
interface FormActionButtonsProps {
  onSave: () => void;
  onCancel: () => void;
}

export function FormActionButtons({ onSave, onCancel }: FormActionButtonsProps) {
  return (
    <div className="flex items-center justify-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onCancel}
        aria-label="Cancel"
        title="Cancel (Esc)"
      >
        <X />
      </Button>
      <Button
        variant="primary"
        size="icon-sm"
        onClick={onSave}
        aria-label="Save"
        title="Save (Enter)"
      >
        <Check />
      </Button>
    </div>
  );
}
