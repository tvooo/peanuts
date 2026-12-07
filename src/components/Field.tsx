import type * as React from "react";
import { useId } from "react";
import { cn } from "@/lib/utils";

interface FieldProps {
  label: React.ReactNode;
  hint?: React.ReactNode;
  /** For several controls (a row of buttons, radios): a labelled group, not a <label> */
  group?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** A form field outside tables: label above the control, optional hint below */
export function Field({ label, hint, group, className, children }: FieldProps) {
  const labelId = useId();
  const content = (
    <>
      <span id={labelId} className="text-sm font-semibold">
        {label}
      </span>
      {children}
      {hint && <span className="text-xs text-ink-muted">{hint}</span>}
    </>
  );
  const classes = cn("flex flex-col gap-1.5", className);
  return group ? (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's legend can't be laid out like the label
    <div role="group" aria-labelledby={labelId} className={classes}>
      {content}
    </div>
  ) : (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as children
    <label className={classes}>{content}</label>
  );
}

/** A titled group of fields inside a dialog or panel */
export function FieldSection({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("flex flex-col gap-4", className)}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</h3>
      {children}
    </section>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: React.ReactNode;
  description?: React.ReactNode;
  /** Shown on the right, e.g. a count */
  aside?: React.ReactNode;
}

/** Radio tiles: one choice of a few, each with an optional description */
export function ChoiceGroup<T extends string>({
  name,
  value,
  onChange,
  choices,
  className,
}: {
  name: string;
  value: T | null;
  onChange: (value: T) => void;
  choices: Choice<T>[];
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {choices.map((choice) => {
        const checked = choice.value === value;
        return (
          <label
            key={choice.value}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
              checked
                ? "border-selection bg-selection-soft/60"
                : "border-line-strong hover:bg-subtle"
            )}
          >
            <input
              type="radio"
              name={name}
              checked={checked}
              onChange={() => onChange(choice.value)}
              className="mt-0.5 size-4 shrink-0 accent-selection"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-semibold">{choice.label}</span>
              {choice.description && (
                <span className="text-xs text-ink-muted">{choice.description}</span>
              )}
            </span>
            {choice.aside && (
              <span className="shrink-0 text-xs tabular-nums text-ink-muted">{choice.aside}</span>
            )}
          </label>
        );
      })}
    </div>
  );
}
