import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type FilterSpec, type FilterState, setToggle } from "@/lib/filters";
import { cn } from "@/lib/utils";
import { toolbarFieldClass } from "./Page";

interface FilterBarProps<T> {
  spec: FilterSpec<T>;
  state: FilterState;
  onChange: (state: FilterState) => void;
  placeholder?: string;
}

/** Search and filter toggles, for a PageToolbar */
export function FilterBar<T>({
  spec,
  state,
  onChange,
  placeholder = "Search…",
}: FilterBarProps<T>) {
  return (
    <>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-faint" />
        <Input
          type="search"
          aria-label="Search"
          placeholder={placeholder}
          value={state.query}
          onChange={(e) => onChange({ ...state, query: e.target.value })}
          className={cn(toolbarFieldClass, "w-64 pl-8")}
        />
      </div>
      {spec.toggles?.map((toggle) => {
        const on = state.enabledToggles.has(toggle.id);
        return (
          <Button
            key={toggle.id}
            size="sm"
            pressed={on}
            onClick={() => onChange(setToggle(state, toggle.id, !on))}
          >
            {toggle.label}
          </Button>
        );
      })}
    </>
  );
}
