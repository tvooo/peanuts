import * as React from "react";
import { inputClass } from "@/components/fields";
import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => (
    <textarea className={cn(inputClass, "h-auto min-h-16 py-2", className)} ref={ref} {...props} />
  )
);
Textarea.displayName = "Textarea";

export { Textarea };
