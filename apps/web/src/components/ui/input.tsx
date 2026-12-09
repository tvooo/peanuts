import * as React from "react";
import { useFieldClass } from "@/components/fields";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, ...props }, ref) => (
    <input className={cn(useFieldClass(), className)} ref={ref} {...props} />
  )
);
Input.displayName = "Input";

export { Input };
