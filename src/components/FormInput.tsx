import * as React from "react";
import { cn } from "@/lib/utils";
import { inputClass } from "./fields";

export const FormInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, ...props }, ref) => (
    <input className={cn(inputClass, className)} ref={ref} {...props} />
  )
);
FormInput.displayName = "FormInput";
