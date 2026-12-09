import { startOfDay } from "date-fns";
import { Plus } from "lucide-react";
import { runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RRule } from "rrule";
import { AmountInput } from "@/components/AmountInput";
import { Combobox } from "@/components/Combobox";
import { DatePicker } from "@/components/DatePicker";
import { Field, FieldSection } from "@/components/Field";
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
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { Account } from "@/models/Account";
import type { Budget } from "@/models/Budget";
import type { Payee } from "@/models/Payee";
import { RecurringTemplate } from "@/models/RecurringTemplate";
import { formatDate } from "@/utils/formatting";
import { processRecurringTemplates } from "@/utils/recurringTransactions";
import { useLedger } from "@/utils/useLedger";
import { budgetOption, budgetOptions, payeeOption } from "./entryOptions";
import { addBudget, addPayee, isNewBudget, isNewPayee, newBudget, newPayee } from "./newEntries";

type FrequencyType = "weekly" | "biweekly" | "monthly" | "yearly";

const FREQUENCIES: [FrequencyType, string][] = [
  ["weekly", "Weekly"],
  ["biweekly", "Biweekly"],
  ["monthly", "Monthly"],
  ["yearly", "Yearly"],
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const WEEKDAYS = [
  { label: "Sun", value: RRule.SU },
  { label: "Mon", value: RRule.MO },
  { label: "Tue", value: RRule.TU },
  { label: "Wed", value: RRule.WE },
  { label: "Thu", value: RRule.TH },
  { label: "Fri", value: RRule.FR },
  { label: "Sat", value: RRule.SA },
];

interface RecurringTemplateModalProps {
  /** Controlled: the template being edited, null when closed. Uncontrolled (omitted): renders a "New template" button */
  template?: RecurringTemplate | null;
  onOpenChange?: (template: RecurringTemplate | null) => void;
}

export const RecurringTemplateModal = observer(function RecurringTemplateModal({
  template: externalTemplate,
  onOpenChange,
}: RecurringTemplateModalProps = {}) {
  const { ledger } = useLedger();
  const [internalTemplate, setInternalTemplate] = useState<RecurringTemplate | null>(null);

  // Use external template if provided, otherwise use internal state
  const template = externalTemplate ?? internalTemplate;
  const setTemplate = onOpenChange ?? setInternalTemplate;

  // Form state
  const [account, setAccount] = useState<Account | null>(null);
  const [payee, setPayee] = useState<Payee | null>(null);
  const [budget, setBudget] = useState<Budget | null>(null);
  /** Cents; negative is spending */
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState<string>("");

  // Schedule state
  const [frequency, setFrequency] = useState<FrequencyType>("monthly");
  const [dayOfWeek, setDayOfWeek] = useState<number>(RRule.MO.weekday); // For weekly/biweekly
  const [dayOfMonth, setDayOfMonth] = useState<number>(1);
  const [isLastDay, setIsLastDay] = useState<boolean>(false);
  const [month, setMonth] = useState<number>(1); // For yearly
  const [startDate, setStartDate] = useState<Date>(new Date());
  const [hasEndDate, setHasEndDate] = useState<boolean>(false);
  const [endDate, setEndDate] = useState<Date | null>(null);

  // Check if we're editing an existing template (it exists in the ledger)
  const isEditing = template && ledger?.recurringTemplates.some((t) => t.id === template.id);

  // When template changes, populate the form
  useEffect(() => {
    if (template?.id) {
      // Editing existing template
      setAccount(template.account);
      setPayee(template.payee);
      setBudget(template.budget);
      setAmount(template.amount);
      setNote(template.note || "");
      setStartDate(template.startDate);
      setHasEndDate(!!template.endDate);
      setEndDate(template.endDate);

      // Parse rrule to determine frequency and settings
      const rule = template.rrule;
      const freq = rule.options.freq;
      const interval = rule.options.interval || 1;

      if (freq === RRule.WEEKLY) {
        setFrequency(interval === 2 ? "biweekly" : "weekly");
        if (rule.options.byweekday && rule.options.byweekday.length > 0) {
          // Handle both Weekday objects and plain numbers
          const weekdayValue = rule.options.byweekday[0];
          // const weekdayNum =
          //   typeof weekdayValue === "number"
          //     ? weekdayValue
          //     : (weekdayValue?.weekday ?? RRule.MO.weekday);
          // setDayOfWeek(weekdayNum);
          setDayOfWeek(weekdayValue);
        }
      } else if (freq === RRule.MONTHLY) {
        setFrequency("monthly");
        if (rule.options.bymonthday && rule.options.bymonthday.length > 0) {
          const day = rule.options.bymonthday[0];
          if (day === -1) {
            setIsLastDay(true);
          } else {
            setDayOfMonth(day);
            setIsLastDay(false);
          }
        }
      } else if (freq === RRule.YEARLY) {
        setFrequency("yearly");
        if (rule.options.bymonth && rule.options.bymonth.length > 0) {
          setMonth(rule.options.bymonth[0]);
        }
        if (rule.options.bymonthday && rule.options.bymonthday.length > 0) {
          const day = rule.options.bymonthday[0];
          if (day === -1) {
            setIsLastDay(true);
          } else {
            setDayOfMonth(day);
            setIsLastDay(false);
          }
        }
      }
    }
  }, [template]);

  // Group budgets by category

  // Generate RRULE string based on current settings
  const generateRRuleString = useCallback((): string => {
    const weekdayStr = WEEKDAYS.find((w) => w.value.weekday === dayOfWeek)?.value.toString();

    if (frequency === "weekly") {
      return `FREQ=WEEKLY;BYDAY=${weekdayStr}`;
    } else if (frequency === "biweekly") {
      return `FREQ=WEEKLY;INTERVAL=2;BYDAY=${weekdayStr}`;
    } else if (frequency === "monthly") {
      if (isLastDay) {
        return "FREQ=MONTHLY;BYMONTHDAY=-1";
      } else {
        return `FREQ=MONTHLY;BYMONTHDAY=${dayOfMonth}`;
      }
    } else {
      // Yearly
      if (isLastDay) {
        return `FREQ=YEARLY;BYMONTH=${month};BYMONTHDAY=-1`;
      } else {
        return `FREQ=YEARLY;BYMONTH=${month};BYMONTHDAY=${dayOfMonth}`;
      }
    }
  }, [dayOfWeek, dayOfMonth, frequency, isLastDay, month]);

  // Calculate preview information
  const previewInfo = useMemo(() => {
    try {
      const rruleString = generateRRuleString();
      const rule = RRule.fromString(rruleString);
      // Set dtstart to properly handle biweekly intervals - normalize to start of day
      const normalizedStart = startOfDay(startDate);
      rule.options.dtstart = normalizedStart;
      const nextOccurrence = rule.after(normalizedStart, false);

      return {
        text: rule.toText(),
        nextDate: nextOccurrence,
        isValid: true,
      };
    } catch (_e) {
      return {
        text: "Invalid schedule",
        nextDate: null,
        isValid: false,
      };
    }
  }, [startDate, generateRRuleString]);

  const resetForm = () => {
    setTemplate(null);
    setAccount(null);
    setPayee(null);
    setBudget(null);
    setAmount(0);
    setNote("");
    setFrequency("monthly");
    setDayOfWeek(RRule.MO.weekday);
    setDayOfMonth(1);
    setIsLastDay(false);
    setMonth(1);
    setStartDate(new Date());
    setHasEndDate(false);
    setEndDate(null);
  };

  const handleCreate = () => {
    if (!ledger || !account) return;

    runInAction(() => {
      const newTemplate = new RecurringTemplate({ ledger, id: null });
      newTemplate.rruleString = generateRRuleString();
      newTemplate.account = account;
      newTemplate.payee = addPayee(ledger, payee);
      newTemplate.budget = addBudget(ledger, budget);
      newTemplate.amount = amount;
      newTemplate.note = note;
      newTemplate.startDate = startOfDay(startDate);
      newTemplate.endDate = hasEndDate && endDate ? startOfDay(endDate) : null;
      // Fresh template: lastGeneratedDate stays null so generation starts from
      // startDate.

      ledger.recurringTemplates.push(newTemplate);
      ledger.incrementVersion();

      // Immediately process the new template to create the first transaction
      processRecurringTemplates(ledger);

      resetForm();
    });
  };

  const handleUpdate = () => {
    if (!ledger || !account || !template || !template.id) return;

    runInAction(() => {
      template.rruleString = generateRRuleString();
      template.account = account;
      template.payee = addPayee(ledger, payee);
      template.budget = addBudget(ledger, budget);
      template.amount = amount;
      template.note = note;
      template.startDate = startOfDay(startDate);
      template.endDate = hasEndDate && endDate ? startOfDay(endDate) : null;
      ledger.incrementVersion();

      // Process templates to update scheduled transactions
      processRecurringTemplates(ledger);

      resetForm();
    });
  };

  // Render weekday selector
  const renderWeekdaySelector = () => (
    <div className="flex gap-1.5">
      {WEEKDAYS.map((weekday) => (
        <Button
          key={weekday.value.weekday}
          type="button"
          className="flex-1 px-0"
          pressed={dayOfWeek === weekday.value.weekday}
          onClick={() => setDayOfWeek(weekday.value.weekday)}
        >
          {weekday.label}
        </Button>
      ))}
    </div>
  );

  const renderDaySelector = () => (
    <div className="grid grid-cols-7 gap-1.5">
      {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
        <Button
          key={day}
          type="button"
          className="px-0 tabular-nums"
          pressed={dayOfMonth === day && !isLastDay}
          onClick={() => {
            setDayOfMonth(day);
            setIsLastDay(false);
          }}
        >
          {day}
        </Button>
      ))}
      <Button
        type="button"
        className="col-span-4"
        pressed={isLastDay}
        onClick={() => setIsLastDay(true)}
      >
        Last day
      </Button>
    </div>
  );

  return (
    <>
      <Dialog
        open={!!template}
        onOpenChange={(open) => {
          if (!open) {
            resetForm();
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{isEditing ? "Edit" : "New"} recurring transaction</DialogTitle>
            <DialogDescription>
              Creates a transaction on each date of the schedule.
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="gap-6">
            <FieldSection title="Transaction">
              <div className="grid grid-cols-2 gap-4">
                <Field label="Account">
                  <NativeSelect
                    value={account?.id || ""}
                    onChange={(e) => {
                      const acc = ledger?.accounts.find((a) => a.id === e.target.value);
                      setAccount(acc || null);
                    }}
                  >
                    <option value="">Choose an account</option>
                    {ledger?.accounts
                      .filter((a) => !a.archived && a.type === "budget")
                      .map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))}
                  </NativeSelect>
                </Field>
                <Field label="Payee">
                  {ledger && (
                    <Combobox
                      noun="payee"
                      options={ledger.payees
                        .slice()
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map(payeeOption)}
                      value={payee ? payeeOption(payee) : null}
                      isNew={isNewPayee(ledger, payee)}
                      onChange={(choice) =>
                        setPayee(choice && "payee" in choice ? choice.payee : null)
                      }
                      onCreate={(name) => setPayee(newPayee(ledger, name))}
                      placeholder="Payee"
                    />
                  )}
                </Field>
                <Field label="Category">
                  {ledger && (
                    <Combobox
                      noun="category"
                      options={budgetOptions(ledger, { none: true })}
                      value={budget ? budgetOption(budget) : null}
                      isNew={isNewBudget(ledger, budget)}
                      onChange={(choice) => setBudget(choice === "split" ? null : choice)}
                      onCreate={(name) => setBudget(newBudget(ledger, name))}
                      placeholder="Category"
                    />
                  )}
                </Field>
                <Field label="Amount" hint="Negative for spending, e.g. −12,50">
                  <AmountInput value={amount} onCommit={(cents) => setAmount(cents ?? 0)} />
                </Field>
              </div>
              <Field label="Note">
                <Input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional"
                />
              </Field>
            </FieldSection>

            <FieldSection title="Schedule" className="border-t border-line pt-6">
              <Field label="Repeats" group>
                <div className="grid grid-cols-4 gap-1.5">
                  {FREQUENCIES.map(([value, label]) => (
                    <Button
                      key={value}
                      type="button"
                      pressed={frequency === value}
                      onClick={() => setFrequency(value)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </Field>

              {frequency === "yearly" && (
                <Field label="Month">
                  <NativeSelect
                    value={month}
                    onChange={(e) => setMonth(parseInt(e.target.value, 10))}
                  >
                    {MONTHS.map((m, idx) => (
                      <option key={m} value={idx + 1}>
                        {m}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}

              {(frequency === "weekly" || frequency === "biweekly") && (
                <Field label="Day of the week" group>
                  {renderWeekdaySelector()}
                </Field>
              )}

              {(frequency === "monthly" || frequency === "yearly") && (
                <Field label="Day of the month" group>
                  {renderDaySelector()}
                </Field>
              )}

              <div className="grid grid-cols-2 gap-4">
                <Field label="Starts" group>
                  <DatePicker aria-label="Start date" value={startDate} onChange={setStartDate} />
                </Field>
                <Field label="Ends" group>
                  <div className="flex h-9 items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label="Has an end date"
                      checked={hasEndDate}
                      onChange={(e) => {
                        setHasEndDate(e.target.checked);
                        if (e.target.checked && !endDate) setEndDate(new Date());
                      }}
                      className="size-4 shrink-0 accent-selection"
                    />
                    {hasEndDate ? (
                      <div className="flex-1">
                        <DatePicker aria-label="End date" value={endDate} onChange={setEndDate} />
                      </div>
                    ) : (
                      <span className="text-sm text-ink-muted">Never</span>
                    )}
                  </div>
                </Field>
              </div>

              <div className="rounded-lg bg-subtle px-4 py-3 text-sm">
                <span className="font-semibold">{previewInfo.text}</span>
                {previewInfo.nextDate && (
                  <span className="text-ink-muted">
                    {" "}
                    · next on{" "}
                    <span className="tabular-nums">{formatDate(previewInfo.nextDate)}</span>
                  </span>
                )}
              </div>
            </FieldSection>
          </DialogBody>

          <DialogFooter>
            {isEditing && (
              <Button
                variant="destructive"
                className="mr-auto"
                onClick={() => {
                  if (!ledger || !template) return;
                  runInAction(() => {
                    const index = ledger.recurringTemplates.indexOf(template);
                    if (index !== -1) {
                      ledger.recurringTemplates.splice(index, 1);
                      ledger.incrementVersion();
                    }
                  });
                  resetForm();
                }}
              >
                Delete
              </Button>
            )}
            <Button onClick={() => resetForm()}>Cancel</Button>
            <Button
              variant="primary"
              onClick={isEditing ? handleUpdate : handleCreate}
              disabled={!account || !previewInfo.isValid}
            >
              {isEditing ? "Save" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {externalTemplate === undefined && (
        <Button
          variant="primary"
          onClick={() => {
            setTemplate(new RecurringTemplate({ ledger: ledger!, id: null }));
            setStartDate(new Date());
          }}
        >
          <Plus />
          New template
        </Button>
      )}
    </>
  );
});
