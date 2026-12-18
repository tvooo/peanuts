import type { LucideIcon } from "lucide-react";

/** Takes the place of a table's rows when it has none */
export function EmptyState({
  icon: Icon,
  title,
  children,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-8 py-16 text-center">
      <Icon size={24} className="text-ink-faint" />
      <p className="text-sm font-semibold">{title}</p>
      {children && <p className="max-w-sm text-sm text-ink-muted">{children}</p>}
      {actions && <div className="mt-2 flex gap-2">{actions}</div>}
    </div>
  );
}
