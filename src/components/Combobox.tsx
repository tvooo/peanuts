import { Check, Plus } from "lucide-react";
import * as React from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { ranked, sameName } from "@/lib/rank";
import { cn } from "@/lib/utils";
import { focusNextField, inputClass } from "./fields";

/**
 * While typing, highlight the best match, so Tab takes it. Off: the typed text is taken as a
 * new entry unless it matches one exactly or an entry was highlighted with the arrow keys.
 */
export const AUTO_HIGHLIGHT_FIRST_MATCH = false;

const CREATE = "__create__";

export interface ComboboxOption<T> {
  id: string;
  label: string;
  value: T;
  /** Heading of the group; the options of a group must be adjacent */
  group?: string;
  icon?: React.ReactNode;
}

interface ComboboxProps<T> {
  options: ComboboxOption<T>[];
  value: ComboboxOption<NoInfer<T>> | null;
  /** Marks the value as one that is created when the form is saved */
  isNew?: boolean;
  /** The chosen option's value, or null when the field was emptied */
  onChange: (value: NoInfer<T> | null) => void;
  /** Takes typed text that matches no option; without it, such text reverts */
  onCreate?: (name: string) => void;
  /** What a created entry is, as in "New payee “Rewe”" */
  noun?: string;
  placeholder?: string;
  className?: string;
  id?: string;
  autoFocus?: boolean;
  "aria-label"?: string;
}

interface Editing {
  /** What the input shows */
  text: string;
  /** What filters the list: empty until something is typed */
  query: string;
  highlight: string | null;
  /** Typed or moved the highlight since entering the field */
  dirty: boolean;
}

/**
 * A text field with a list of options; see docs/transaction-entry.md for how it behaves.
 * The value is taken when the field is left (Tab, blur, a click) or with Enter.
 */
function ComboboxInner<T>(
  {
    options,
    value,
    isNew,
    onChange,
    onCreate,
    noun = "entry",
    placeholder,
    className,
    id,
    autoFocus,
    "aria-label": ariaLabel,
  }: ComboboxProps<T>,
  ref: React.ForwardedRef<HTMLInputElement>
) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle(ref, () => inputRef.current!);
  const listId = React.useId();
  const optionDomId = (optionId: string) => `${listId}-${optionId}`;

  const [open, setOpen] = React.useState(false);
  // Mirrored in a ref, so handlers running in the same event (keydown, then blur) see updates
  const [editing, setEditingState] = React.useState<Editing | null>(null);
  const editingRef = React.useRef<Editing | null>(null);
  const setEditing = (next: Editing | null) => {
    editingRef.current = next;
    setEditingState(next);
  };

  const query = editing?.query.trim() ?? "";
  const matches = React.useMemo(
    () => (query ? ranked(options, query, (o) => o.label) : options),
    [options, query]
  );
  const canCreate = !!onCreate && !!query && !matches.some((o) => sameName(o.label, query));
  const navigable = [...(canCreate ? [CREATE] : []), ...matches.map((o) => o.id)];
  const highlight = editing?.highlight ?? null;

  const highlightFor = (text: string): string | null => {
    const q = text.trim();
    if (!q) return null;
    const found = ranked(options, q, (o) => o.label);
    const exact = found.find((o) => sameName(o.label, q));
    if (exact) return exact.id;
    if (onCreate && !AUTO_HIGHLIGHT_FIRST_MATCH) return CREATE;
    return found[0]?.id ?? (onCreate ? CREATE : null);
  };

  /** The state on entering the field: the current value, the whole list */
  const initial = (): Editing => ({
    text: value?.label ?? "",
    query: "",
    highlight: value?.id ?? null,
    dirty: false,
  });

  const commit = () => {
    const current = editingRef.current;
    if (!current?.dirty) return;
    const name = current.query.trim();
    let text = value?.label ?? "";
    if (current.highlight === CREATE && name) {
      onCreate?.(name);
      text = name;
    } else if (current.highlight) {
      const option = options.find((o) => o.id === current.highlight);
      if (option) {
        onChange(option.value);
        text = option.label;
      }
    } else if (!current.text.trim()) {
      onChange(null);
      text = "";
    }
    setEditing({ text, query: "", highlight: null, dirty: false });
  };

  const choose = (optionId: string) => {
    editingRef.current = { ...(editingRef.current ?? initial()), highlight: optionId, dirty: true };
    commit();
    setOpen(false);
    if (inputRef.current) focusNextField(inputRef.current);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const current = editingRef.current ?? initial();
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        if (!open) {
          setOpen(true);
          return;
        }
        const index = current.highlight ? navigable.indexOf(current.highlight) : -1;
        const next =
          e.key === "ArrowDown"
            ? navigable[Math.min(index + 1, navigable.length - 1)]
            : navigable[Math.max(index - 1, 0)];
        if (next) setEditing({ ...current, highlight: next, dirty: true });
        return;
      }
      case "Enter":
        // With the list closed, Enter is the form's (saves the row)
        if (!open) {
          commit();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        commit();
        setOpen(false);
        return;
      case "Escape":
        setOpen(false);
        // Unchanged: Escape is the form's (cancels the row)
        if (!current.dirty) return;
        e.preventDefault();
        e.stopPropagation();
        setEditing(initial());
        requestAnimationFrame(() => inputRef.current?.select());
        return;
      case "Tab":
        commit();
        setOpen(false);
        return;
    }
  };

  // Keep the highlighted option in view
  React.useEffect(() => {
    if (open && highlight) {
      document.getElementById(optionDomId(highlight))?.scrollIntoView({ block: "nearest" });
    }
  });

  const renderOption = (
    optionId: string,
    content: React.ReactNode,
    extra?: React.ReactNode,
    className?: string
  ) => (
    // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the input
    <div
      key={optionId}
      id={optionDomId(optionId)}
      role="option"
      tabIndex={-1}
      aria-selected={highlight === optionId}
      onClick={() => choose(optionId)}
      className={cn(
        "flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm",
        highlight === optionId ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
        className
      )}
    >
      {content}
      {extra}
    </div>
  );

  let previousGroup: string | undefined;

  return (
    <Popover open={open} onOpenChange={(o) => !o && setOpen(false)}>
      <PopoverAnchor asChild>
        <div className={cn("relative w-full", className)}>
          <input
            ref={inputRef}
            id={id}
            type="text"
            role="combobox"
            aria-label={ariaLabel}
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && highlight ? optionDomId(highlight) : undefined}
            autoComplete="off"
            // biome-ignore lint/a11y/noAutofocus: callers opt in, e.g. a popover with one field
            autoFocus={autoFocus}
            placeholder={placeholder}
            className={cn(inputClass, isNew && !editing && "pr-12")}
            value={editing ? editing.text : (value?.label ?? "")}
            onFocus={(e) => {
              setEditing(initial());
              setOpen(true);
              e.currentTarget.select();
            }}
            onClick={() => setOpen(true)}
            onChange={(e) => {
              const text = e.target.value;
              setEditing({ text, query: text, highlight: highlightFor(text), dirty: true });
              setOpen(true);
            }}
            onKeyDown={handleKeyDown}
            onBlur={() => {
              commit();
              setOpen(false);
              setEditing(null);
            }}
          />
          {isNew && !editing && (
            <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground text-xs">
              (new)
            </span>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="max-h-[min(20rem,var(--radix-popover-content-available-height))] w-auto min-w-[var(--radix-popover-trigger-width)] max-w-sm overflow-y-auto p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // Keep focus in the input: clicking the list must not blur it
        onMouseDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (e.target === inputRef.current) e.preventDefault();
        }}
        // Inside a modal dialog, react-remove-scroll cancels wheel/touch events on the portaled list
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
      >
        <div id={listId} role="listbox">
          {canCreate &&
            renderOption(
              CREATE,
              <>
                <Plus size={14} className="shrink-0" />
                <span className="flex-1 truncate">
                  New {noun} “{query}”
                </span>
              </>
            )}
          {matches.map((option) => {
            const heading =
              !query && option.group && option.group !== previousGroup ? option.group : null;
            previousGroup = option.group;
            return (
              <React.Fragment key={option.id}>
                {heading && (
                  <div className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">
                    {heading}
                  </div>
                )}
                {renderOption(
                  option.id,
                  <>
                    {option.icon}
                    <span className="flex-1 truncate">{option.label}</span>
                  </>,
                  <>
                    {query && option.group && (
                      <span className="shrink-0 text-muted-foreground text-xs">{option.group}</span>
                    )}
                    {option.id === value?.id && (
                      <Check size={14} className="shrink-0" aria-label="Current" />
                    )}
                  </>
                )}
              </React.Fragment>
            );
          })}
          {navigable.length === 0 && (
            <div className="px-2 py-1.5 text-muted-foreground text-sm">No matches</div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export const Combobox = React.forwardRef(ComboboxInner) as <T>(
  props: ComboboxProps<T> & { ref?: React.Ref<HTMLInputElement> }
) => React.ReactElement;
