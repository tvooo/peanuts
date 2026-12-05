import {
  Archive,
  BarChart3,
  CalendarSync,
  ChartSpline,
  ChevronDown,
  LayoutDashboard,
  type LucideIcon,
  PiggyBank,
  Plus,
  Save,
  Users,
  Wallet,
} from "lucide-react";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import { NavLink } from "react-router";
import { CreateAccountModal } from "@/components/CreateAccountModal";
import { Currency } from "@/components/Currency";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { Account } from "@/models/Account";
import { useLedger } from "@/utils/useLedger";

export const navItems = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { title: "Budget", url: "/budget", icon: Wallet },
  { title: "Recurring", url: "/recurring", icon: CalendarSync },
  { title: "Reports", url: "/reports", icon: BarChart3 },
  { title: "Payees", url: "/payees", icon: Users },
];

type AccountType = "budget" | "tracking";

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
    isActive
      ? "bg-secondary font-medium text-secondary-foreground"
      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
  );

export const Sidebar = observer(function Sidebar() {
  const { ledger, saveLedger } = useLedger();
  const [createType, setCreateType] = useState<AccountType | null>(null);
  const accounts = ledger?.accounts ?? [];
  const open = (type: AccountType) => accounts.filter((a) => !a.archived && a.type === type);
  const archived = accounts.filter((a) => a.archived);

  return (
    <aside className="flex h-screen w-60 shrink-0 flex-col border-r bg-card">
      <div className="flex h-16 shrink-0 items-center gap-2 px-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-primary">
          <PiggyBank size={18} color="white" />
        </div>
        <strong className="truncate text-sm">{ledger?.name}</strong>
        <Button
          onClick={saveLedger}
          disabled={!ledger?.isDirty}
          size="sm"
          variant="ghost"
          className="relative ml-auto"
          title="Save (⌘S)"
          aria-label="Save"
        >
          <Save size={16} />
          {ledger?.isDirty && (
            <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-orange-500" />
          )}
        </Button>
      </div>

      <nav className="flex grow flex-col gap-4 overflow-y-auto px-2 pb-4">
        <div className="flex flex-col gap-0.5">
          {navItems.map((item) => (
            <NavLink key={item.url} to={item.url} className={linkClass}>
              <item.icon size={16} />
              {item.title}
            </NavLink>
          ))}
        </div>

        <AccountGroup
          title="Accounts"
          accounts={open("budget")}
          onAdd={() => setCreateType("budget")}
        />
        {open("tracking").length > 0 && (
          <AccountGroup
            title="Tracking"
            icon={ChartSpline}
            accounts={open("tracking")}
            onAdd={() => setCreateType("tracking")}
          />
        )}
        {archived.length > 0 && (
          <AccountGroup title="Archived" icon={Archive} accounts={archived} defaultOpen={false} />
        )}
      </nav>

      <CreateAccountModal
        open={createType !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setCreateType(null);
        }}
        defaultType={createType ?? "budget"}
      />
    </aside>
  );
});

const AccountGroup = observer(function AccountGroup({
  title,
  icon: Icon,
  accounts,
  onAdd,
  defaultOpen = true,
}: {
  title: string;
  icon?: LucideIcon;
  accounts: Account[];
  onAdd?: () => void;
  defaultOpen?: boolean;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className="group/collapsible">
      <div className="group/header flex items-center px-2 text-xs font-medium text-muted-foreground">
        <CollapsibleTrigger className="flex grow items-center gap-1.5 py-1 hover:text-foreground">
          {Icon && <Icon size={14} />}
          {title}
          <ChevronDown
            size={14}
            className="transition-transform group-data-[state=closed]/collapsible:-rotate-90"
          />
        </CollapsibleTrigger>
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            aria-label={`Add ${title.toLowerCase()} account`}
            className="rounded-md p-1 opacity-0 transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover/header:opacity-100"
          >
            <Plus size={14} />
          </button>
        )}
      </div>
      <CollapsibleContent className="mt-0.5 flex flex-col gap-0.5">
        {accounts.length === 0 && onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="px-2 py-1.5 text-left text-xs text-muted-foreground underline hover:text-foreground"
          >
            Add your first account
          </button>
        )}
        {accounts.map((account) => (
          <NavLink
            key={account.id}
            to={`/ledger/${account.name}`}
            className={(state) => cn(linkClass(state), "justify-between")}
          >
            <span className="flex min-w-0 items-center gap-1.5" title={account.name}>
              <span className="truncate">{account.name}</span>
              {account.uncategorizedTransactionCount > 0 && (
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                  title={`${account.uncategorizedTransactionCount} uncategorized`}
                />
              )}
            </span>
            <Currency
              amount={account.currentBalance}
              className={cn("shrink-0 text-xs", account.currentBalance < 0 && "text-red-600")}
            />
          </NavLink>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
});
