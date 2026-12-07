import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  [
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap border font-semibold transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-1",
    "disabled:pointer-events-none disabled:opacity-45",
    "[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  ],
  {
    variants: {
      variant: {
        secondary: "border-line-strong bg-surface text-ink hover:bg-subtle",
        primary: "border-transparent bg-positive-soft text-positive-ink hover:bg-positive-soft/70",
        destructive:
          "border-transparent bg-negative-soft text-negative-ink hover:bg-negative-soft/70",
        ghost: "border-transparent text-ink-muted hover:bg-subtle hover:text-ink",
      },
      size: {
        md: "h-9 rounded-lg px-4 text-sm",
        sm: "h-7 rounded-md px-3 text-[13px]",
        icon: "size-9 rounded-lg",
        "icon-sm": "size-7 rounded-md",
      },
      pressed: {
        true: "border-selection/30 bg-selection-soft text-selection-ink hover:bg-selection-soft",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    Omit<VariantProps<typeof buttonVariants>, "pressed"> {
  asChild?: boolean;
  /** Toggle buttons (filters): on is shown in the selection colour */
  pressed?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, pressed, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, pressed, className }))}
        ref={ref}
        aria-pressed={pressed}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
