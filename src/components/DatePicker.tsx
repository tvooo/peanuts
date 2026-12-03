import { addDays, isSameMonth, startOfMonth } from "date-fns";
import * as React from "react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { formatGermanDate, parseGermanDate } from "@/utils/dateUtils";

interface DatePickerProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> {
  value: Date | null;
  onChange: (date: Date | null) => void;
}

function DatePickerInner(
  { value, onChange, className, disabled, ...inputProps }: DatePickerProps,
  ref: React.ForwardedRef<HTMLInputElement>
) {
  const [open, setOpen] = React.useState(false);
  const [inputValue, setInputValue] = React.useState("");
  const [selectedDate, setSelectedDate] = React.useState<Date | null>(null);
  const [month, setMonth] = React.useState<Date>(new Date());
  const [isTextMode, setIsTextMode] = React.useState(false);

  const inputRef = React.useRef<HTMLInputElement>(null);

  // Forward the ref
  React.useImperativeHandle(ref, () => inputRef.current!);

  // Sync input value with prop value
  React.useEffect(() => {
    if (value) {
      setInputValue(formatGermanDate(value));
      setSelectedDate(value);
      setMonth(startOfMonth(value));
    } else {
      setInputValue("");
      setSelectedDate(null);
    }
  }, [value]);

  // Handle calendar selection
  const handleCalendarSelect = React.useCallback(
    (date: Date | undefined) => {
      if (date) {
        setSelectedDate(date);
        setInputValue(formatGermanDate(date));
        onChange(date);
        setOpen(false);
        setIsTextMode(false);
      }
    },
    [onChange]
  );

  // Applies typed text right away; invalid text reverts to the current value
  const commitText = React.useCallback(() => {
    if (!isTextMode) return;
    setIsTextMode(false);
    const parsed = parseGermanDate(inputValue);
    const next = parsed ?? value;
    setInputValue(next ? formatGermanDate(next) : "");
    setSelectedDate(next);
    if (parsed) onChange(parsed);
  }, [isTextMode, inputValue, value, onChange]);

  // Handle keyboard navigation
  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      // Open with arrows when closed
      if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        setOpen(true);
        return;
      }

      // Clear with backspace (first press)
      if (e.key === "Backspace" && inputValue && !isTextMode) {
        e.preventDefault();
        setInputValue("");
        setSelectedDate(null);
        setIsTextMode(true);
        setOpen(false);
        onChange(null);
        return;
      }

      // Navigate calendar with arrows
      if (open && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation(); // Don't let form row see this

        const current = selectedDate || new Date();
        let newDate: Date;

        switch (e.key) {
          case "ArrowLeft":
            newDate = addDays(current, -1);
            break;
          case "ArrowRight":
            newDate = addDays(current, 1);
            break;
          case "ArrowUp":
            newDate = addDays(current, -7);
            break;
          case "ArrowDown":
            newDate = addDays(current, 7);
            break;
          default:
            return;
        }

        setSelectedDate(newDate);
        setInputValue(formatGermanDate(newDate));
        onChange(newDate);

        // Update month if crossed boundary
        if (!isSameMonth(newDate, month)) {
          setMonth(startOfMonth(newDate));
        }
        return;
      }

      // Enter commits typed text before the form row saves; invalid text doesn't save
      if (e.key === "Enter") {
        if (isTextMode && !parseGermanDate(inputValue)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        commitText();
        setOpen(false);
        return;
      }

      // Tab closes (validation in blur handler)
      if (e.key === "Tab") {
        setOpen(false);
        // Don't preventDefault - normal tab flow
      }

      // Escape NOT handled - bubbles to form row
    },
    [open, inputValue, isTextMode, selectedDate, month, onChange, commitText]
  );

  // Handle input change (text entry)
  const handleInputChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const newValue = e.target.value;
      setInputValue(newValue);
      setIsTextMode(true);

      // Try to parse as we type (for immediate calendar feedback)
      const parsed = parseGermanDate(newValue);
      if (parsed) {
        setSelectedDate(parsed);
        if (!isSameMonth(parsed, month)) {
          setMonth(startOfMonth(parsed));
        }
      }

      // Open popover if closed
      if (!open) {
        setOpen(true);
      }
    },
    [open, month]
  );

  // Commit on blur; closing waits so a click on the calendar still lands
  const handleBlur = React.useCallback(() => {
    commitText();
    setTimeout(() => setOpen(false), 200);
  }, [commitText]);

  // Handle focus
  const handleFocus = React.useCallback(() => {
    setOpen(true);
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          onFocus={handleFocus}
          disabled={disabled}
          placeholder="dd.MM.yyyy"
          className={cn(
            "h-9 w-full rounded-md border border-input bg-white px-3 py-1",
            "text-sm shadow-sm transition-colors",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            "disabled:cursor-not-allowed disabled:opacity-50",
            className
          )}
          {...inputProps}
        />
      </PopoverAnchor>
      <PopoverContent
        className="w-auto p-0"
        align="start"
        side="bottom"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          // Don't close if clicking the input itself
          if (e.target === inputRef.current) {
            e.preventDefault();
          }
        }}
      >
        <Calendar
          mode="single"
          selected={selectedDate || undefined}
          onSelect={handleCalendarSelect}
          month={month}
          onMonthChange={setMonth}
        />
      </PopoverContent>
    </Popover>
  );
}

export const DatePicker = React.forwardRef(DatePickerInner);
DatePicker.displayName = "DatePicker";
