import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { type FilterSpec, type FilterState, setToggle } from "@/lib/filters";
import { cn } from "@/lib/utils";

interface FilterBarProps<T> {
  spec: FilterSpec<T>;
  state: FilterState;
  onChange: (state: FilterState) => void;
  placeholder?: string;
  className?: string;
}

export function FilterBar<T>({
  spec,
  state,
  onChange,
  placeholder = "Search...",
  className,
}: FilterBarProps<T>) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <Input
        type="text"
        placeholder={placeholder}
        value={state.query}
        onChange={(e) => onChange({ ...state, query: e.target.value })}
        className="w-64"
      />
      {spec.toggles?.map((toggle) => (
        // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox is inside the label
        <label
          key={toggle.id}
          className="flex items-center gap-1.5 text-sm cursor-pointer select-none"
        >
          <Checkbox
            checked={state.enabledToggles.has(toggle.id)}
            onCheckedChange={(checked) => onChange(setToggle(state, toggle.id, checked === true))}
          />
          {toggle.label}
        </label>
      ))}
    </div>
  );
}
