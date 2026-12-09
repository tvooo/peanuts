import { cn } from "@/lib/utils";

/** Title and badges, page actions on the right; figures and navigation below */
export function PageHeader({
  title,
  badges,
  actions,
  children,
}: {
  title: React.ReactNode;
  badges?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex shrink-0 flex-col gap-4 border-b border-line px-8 pt-6 pb-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-[28px] font-bold leading-tight tracking-tight">{title}</h1>
          {badges}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="flex flex-wrap items-end gap-x-10 gap-y-3">{children}</div>}
    </header>
  );
}

/** A labelled number in the page header */
export function Figure({
  label,
  children,
  className,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
      <span className={cn("text-lg font-semibold tabular-nums", className)}>{children}</span>
    </div>
  );
}

/** The filter bar between header and content */
export function PageToolbar({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-ground/50 px-8 py-2.5">
      {children}
    </div>
  );
}

/** Small fields for the toolbar, matching sm buttons */
export const toolbarFieldClass = "h-7 rounded-md text-[13px]";
