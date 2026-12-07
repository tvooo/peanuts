import { addDays, addMonths, isSameDay, startOfMonth, startOfToday } from "date-fns";
import * as React from "react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { formatGermanDate, parseGermanDate } from "@/utils/dateUtils";
import { focusNextField, useFieldClass } from "./fields";

interface DatePickerProps {
  value: Date | null;
  onChange: (date: Date) => void;
  className?: string;
  id?: string;
  "aria-label"?: string;
}

interface Editing {
  text: string;
  /** The date the text stands for, null while it isn't one */
  date: Date | null;
  /** Typed or moved the date since entering the field */
  dirty: boolean;
}

const MOVES: Record<string, (date: Date) => Date> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};

/**
 * A date field with a calendar; see docs/transaction-entry.md for how it behaves.
 * The date is taken when the field is left (Tab, blur, a click) or with Enter.
 */
function DatePickerInner(
  { value, onChange, className, id, "aria-label": ariaLabel }: DatePickerProps,
  ref: React.ForwardedRef<HTMLInputElement>
) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle(ref, () => inputRef.current!);

  const [open, setOpen] = React.useState(false);
  const [month, setMonth] = React.useState(() => startOfMonth(value ?? startOfToday()));
  // Mirrored in a ref, so handlers running in the same event (keydown, then blur) see updates
  const [editing, setEditingState] = React.useState<Editing | null>(null);
  const editingRef = React.useRef<Editing | null>(null);
  const setEditing = (next: Editing | null) => {
    editingRef.current = next;
    setEditingState(next);
  };

  const show = (date: Date | null, dirty: boolean) => {
    setEditing({ text: date ? formatGermanDate(date) : "", date, dirty });
    if (date) setMonth(startOfMonth(date));
  };

  const commit = () => {
    const current = editingRef.current;
    if (!current?.dirty) return;
    // Text that isn't a date reverts
    const date = current.date ?? value;
    if (current.date && !(value && isSameDay(current.date, value))) onChange(current.date);
    show(date, false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const current = editingRef.current;
    const move = MOVES[e.key];
    if (move && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      show(move(current?.date ?? value ?? startOfToday()), true);
      setOpen(true);
      return;
    }
    switch (e.key) {
      case "Enter":
        commit();
        // With the calendar closed, Enter is the form's (saves the row)
        if (!open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        return;
      case "Escape":
        setOpen(false);
        // Unchanged: Escape is the form's (cancels the row)
        if (!current?.dirty) return;
        e.preventDefault();
        e.stopPropagation();
        show(value, false);
        requestAnimationFrame(() => inputRef.current?.select());
        return;
      case "Tab":
        commit();
        setOpen(false);
        return;
    }
  };

  const fieldClass = useFieldClass();

  return (
    <Popover open={open} onOpenChange={(o) => !o && setOpen(false)}>
      <PopoverAnchor asChild>
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          autoComplete="off"
          placeholder="dd.mm.yyyy"
          className={cn(fieldClass, className)}
          value={editing ? editing.text : value ? formatGermanDate(value) : ""}
          onFocus={(e) => {
            show(value, false);
            setOpen(true);
            e.currentTarget.select();
          }}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            const date = parseGermanDate(e.target.value);
            setEditing({ text: e.target.value, date, dirty: true });
            if (date) setMonth(startOfMonth(date));
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            commit();
            setOpen(false);
            setEditing(null);
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        className="w-auto p-0"
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // Keep focus in the input: clicking the calendar must not blur it
        onMouseDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (e.target === inputRef.current) e.preventDefault();
        }}
      >
        <Calendar
          mode="single"
          required
          selected={(editing ? editing.date : value) ?? undefined}
          onSelect={(date) => {
            if (!date) return;
            onChange(date);
            show(date, false);
            setOpen(false);
            if (inputRef.current) focusNextField(inputRef.current);
          }}
          month={month}
          onMonthChange={setMonth}
        />
      </PopoverContent>
    </Popover>
  );
}

export const DatePicker = React.forwardRef(DatePickerInner);
DatePicker.displayName = "DatePicker";
