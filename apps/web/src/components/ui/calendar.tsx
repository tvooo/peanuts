import { ChevronLeft, ChevronRight } from "lucide-react"
import * as React from "react"
import { DayPicker } from "react-day-picker"

import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type CalendarProps = React.ComponentProps<typeof DayPicker>

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn("p-3", className)}
      classNames={{
        months: "flex flex-col sm:flex-row space-y-4 sm:space-x-4 sm:space-y-0",
        month: "relative space-y-4",
        month_caption: "flex justify-center pt-1 relative items-center h-7",
        caption_label: "text-sm font-semibold",
        nav: "absolute top-4 left-4 right-0 flex items-center justify-between h-7 z-10",
        button_previous: cn(
          buttonVariants({ variant: "ghost", size: "icon-sm" })
        ),
        button_next: cn(
          buttonVariants({ variant: "ghost", size: "icon-sm" })
        ),
        month_grid: "w-full border-collapse",
        weekdays: "",
        weekday:
          "w-8 text-center text-xs font-semibold text-ink-muted",
        week: "",
        day: "p-0 text-center text-sm relative focus-within:relative focus-within:z-20",
        day_button: cn(
          buttonVariants({ variant: "ghost", size: "icon-sm" }),
          "size-8 font-normal text-ink tabular-nums"
        ),
        range_start: "day-range-start rounded-l-md",
        range_end: "day-range-end rounded-r-md",
        selected: "[&>button]:bg-selection [&>button]:font-semibold [&>button]:text-white [&>button]:hover:bg-selection [&>button]:hover:text-white",
        today: "[&>button]:font-bold [&>button]:text-selection-ink",
        outside:
          "[&>button]:text-ink-faint",
        disabled: "opacity-50",
        range_middle:
          "rounded-none [&>button]:bg-selection-soft [&>button]:text-selection-ink",
        hidden: "invisible",
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === "left" ? (
            <ChevronLeft className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          ),
      }}
      {...props}
    />
  )
}
Calendar.displayName = "Calendar"

export { Calendar }
