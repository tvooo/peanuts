import * as React from "react";
import { useFieldClass } from "@/components/fields";
import { cn } from "@/lib/utils";

const NativeSelect = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(
  ({ className, ...props }, ref) => (
    <select className={cn(useFieldClass(), "pr-8", className)} ref={ref} {...props} />
  )
);
NativeSelect.displayName = "NativeSelect";

export { NativeSelect };
