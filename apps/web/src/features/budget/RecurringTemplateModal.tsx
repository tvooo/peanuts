import { getDaysInMonth } from "date-fns";
import { Plus } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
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
import { dateOf, sameValue, toPlainDate } from "@/models/fields";
import type { Payee } from "@/models/Payee";
import { RecurringTemplate } from "@/models/RecurringTemplate";
import { dayBefore, firstAfter, type Rule, rruleOf, toRRule } from "@/models/repeats";
import { formatDate } from "@/utils/formatting";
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

/** Monday = 1, as rules count them */
const WEEKDAYS = [
  { label: "Sun", value: 7 },
  { label: "Mon", value: 1 },
  { label: "Tue", value: 2 },
  { label: "Wed", value: 3 },
  { label: "Thu", value: 4 },
  { label: "Fri", value: 5 },
  { label: "Sat", value: 6 },
];

interface Schedule {
  frequency: FrequencyType;
  dayOfWeek: number;
  dayOfMonth: number;
  isLastDay: boolean;
  /** 1–12, for yearly */
  month: number;
  end: string | null;
}

/** The rule for a schedule from `start` on; a yearly one starts on its first date from there */
function ruleFor(schedule: Schedule, start: string): Rule {
  const { frequency, dayOfWeek, dayOfMonth, isLastDay, month, end } = schedule;
  const day = isLastDay ? 31 : dayOfMonth;
  if (frequency === "weekly" || frequency === "biweekly")
    return {
      every: frequency === "biweekly" ? 2 : 1,
      unit: "week",
      weekdays: [dayOfWeek],
      day: null,
      start,
      end,
    };
  if (frequency === "monthly") return { every: 1, unit: "month", weekdays: null, day, start, end };
  const on = (year: number) => {
    const first = new Date(year, month - 1, 1);
    return toPlainDate(new Date(year, month - 1, Math.min(day, getDaysInMonth(first))));
  };
  const year = Number(start.slice(0, 4));
  const first = on(year) >= start ? on(year) : on(year + 1);
  return { every: 1, unit: "year", weekdays: null, day, start: first, end };
}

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
  const [dayOfWeek, setDayOfWeek] = useState<number>(1); // For weekly/biweekly
  const [dayOfMonth, setDayOfMonth] = useState<number>(1);
  const [isLastDay, setIsLastDay] = useState<boolean>(false);
  const [month, setMonth] = useState<number>(1); // For yearly
  const [startDate, setStartDate] = useState<Date>(new Date());
  const [hasEndDate, setHasEndDate] = useState<boolean>(false);
  const [endDate, setEndDate] = useState<Date | null>(null);

  const isEditing = !!template && !!ledger?.isLive(template);
  /** A template made from a transaction starts on its date */
  const fromTransaction = !!template?.source;

  // When template changes, populate the form
  useEffect(() => {
    if (!template) return;
    setAccount(template.account);
    setPayee(template.payee);
    setBudget(template.budget);
    setAmount(template.amount);
    setNote(template.note || "");
    const rule = template.rule;
    if (!rule) return;
    const start = dateOf(rule.start);
    setStartDate(start);
    setHasEndDate(!!rule.end);
    setEndDate(rule.end ? dateOf(rule.end) : null);
    const day = rule.day ?? start.getDate();
    setDayOfMonth(day);
    setIsLastDay(day === 31);
    setMonth(start.getMonth() + 1);
    if (rule.unit === "week") {
      setFrequency(rule.every === 2 ? "biweekly" : "weekly");
      setDayOfWeek(rule.weekdays?.[0] ?? 1);
    } else setFrequency(rule.unit === "year" ? "yearly" : "monthly");
  }, [template]);

  const schedule: Schedule = {
    frequency,
    dayOfWeek,
    dayOfMonth,
    isLastDay,
    month,
    end: hasEndDate && endDate ? toPlainDate(endDate) : null,
  };

  /** The rule to save: a changed rule starts today or later */
  const rule = (() => {
    const picked = toPlainDate(startDate);
    const same = ruleFor(schedule, picked);
    if (!isEditing || sameValue(same, template?.rule ?? null)) return same;
    const today = ledger?.today ?? picked;
    return ruleFor(schedule, picked > today ? picked : today);
  })();

  const previewInfo = (() => {
    const next = firstAfter(rule, dayBefore(ledger?.today ?? rule.start));
    return {
      text: rruleOf(toRRule(rule), rule.start).toText(),
      nextDate: next ? dateOf(next) : null,
      isValid: true,
    };
  })();

  const resetForm = () => {
    setTemplate(null);
    setAccount(null);
    setPayee(null);
    setBudget(null);
    setAmount(0);
    setNote("");
    setFrequency("monthly");
    setDayOfWeek(1);
    setDayOfMonth(1);
    setIsLastDay(false);
    setMonth(1);
    setStartDate(new Date());
    setHasEndDate(false);
    setEndDate(null);
  };

  const handleCreate = () => {
    if (!ledger || !account || !template) return;
    ledger.act(() => {
      const values = {
        account,
        payee: addPayee(ledger, payee),
        budget: addBudget(ledger, budget),
        amount,
        note,
      };
      if (template.source) {
        const { start: _, ...withoutStart } = rule;
        ledger.convertToTemplate(template.source, withoutStart, values);
        return;
      }
      Object.assign(template, values, { rule });
      ledger.add(template);
    });
    void ledger.generate();
    resetForm();
  };

  const handleUpdate = () => {
    if (!ledger || !account || !template) return;
    ledger.act(() => {
      const values = {
        rule,
        account,
        payee: addPayee(ledger, payee),
        budget: addBudget(ledger, budget),
        amount,
        note,
      };
      ledger.change(template, (t) => Object.assign(t, values));
    });
    void ledger.generate();
    resetForm();
  };

  // Render weekday selector
  const renderWeekdaySelector = () => (
    <div className="flex gap-1.5">
      {WEEKDAYS.map((weekday) => (
        <Button
          key={weekday.value}
          type="button"
          className="flex-1 px-0"
          pressed={dayOfWeek === weekday.value}
          onClick={() => setDayOfWeek(weekday.value)}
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
                    disabled={fromTransaction}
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
                  {fromTransaction ? (
                    <span className="flex h-9 items-center text-sm tabular-nums">
                      {formatDate(startDate)}
                    </span>
                  ) : (
                    <DatePicker aria-label="Start date" value={startDate} onChange={setStartDate} />
                  )}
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
                  ledger.deleteTemplate(template);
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
