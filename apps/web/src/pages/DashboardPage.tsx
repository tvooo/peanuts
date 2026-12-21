import { startOfMonth } from "date-fns";
import { ChevronRight, CircleAlert, CircleCheck, Plus } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { CreateAccountModal } from "@/components/CreateAccountModal";
import { Currency } from "@/components/Currency";
import { Figure, PageHeader } from "@/components/Page";
import { AmountCell } from "@/components/Table";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Account } from "@/models/Account";
import { PageLayout } from "@/PageLayout";
import { formatCurrency } from "@/utils/formatting";
import { useLedger } from "@/utils/useLedger";

const sum = (accounts: Account[]) => accounts.reduce((total, a) => total + a.currentBalance, 0);

export const DashboardPage = observer(function DashboardPage() {
  const { ledger } = useLedger();
  const navigate = useNavigate();
  const [createAccountType, setCreateAccountType] = useState<"budget" | "tracking" | null>(null);

  if (!ledger) {
    navigate("/");
    return null;
  }

  const month = startOfMonth(new Date());
  const open = ledger.accounts.filter((a) => !a.archived);
  const budgetAccounts = open.filter((a) => a.type === "budget");
  const trackingAccounts = open.filter((a) => a.type === "tracking");
  const availableToBudget = ledger.availableToBudget(month);

  const attention: AttentionItem[] = [
    ...(availableToBudget < 0
      ? [
          {
            key: "over-assigned",
            to: "/budget",
            title: "More assigned than you have",
            detail: "This month's budget",
            amount: availableToBudget,
          },
        ]
      : []),
    ...ledger.activeBudgets
      .map((budget) => ({ budget, available: ledger.budgetAvailableForMonth(budget, month) }))
      .filter(({ available }) => available < 0)
      .map(({ budget, available }) => ({
        key: `overspent-${budget.id}`,
        to: "/budget",
        title: `${budget.name} is overspent`,
        detail: budget.budgetCategory?.name ?? "Envelope",
        amount: available,
      })),
    ...open
      .filter((account) => account.uncategorizedTransactionCount > 0)
      .map((account) => {
        const count = account.uncategorizedTransactionCount;
        return {
          key: `uncategorized-${account.id}`,
          to: `/ledger/${account.name}`,
          title: `${count} uncategorized ${count === 1 ? "transaction" : "transactions"}`,
          detail: account.name,
        };
      }),
  ];

  return (
    <PageLayout>
      <PageHeader
        title="Dashboard"
        actions={
          <Button onClick={() => setCreateAccountType("budget")}>
            <Plus />
            New account
          </Button>
        }
      >
        <Figure label="Net worth">
          <Currency amount={sum(open)} />
        </Figure>
        <Figure
          label="Available to budget"
          className={availableToBudget < 0 ? "text-negative-ink" : "text-positive-ink"}
        >
          <Link to="/budget" className="amount hover:underline">
            {formatCurrency(availableToBudget)}
          </Link>
        </Figure>
        <Figure label="Budget accounts">
          <Currency amount={sum(budgetAccounts)} />
        </Figure>
        {trackingAccounts.length > 0 && (
          <Figure label="Tracking accounts">
            <Currency amount={sum(trackingAccounts)} />
          </Figure>
        )}
      </PageHeader>

      <div className="grid max-w-6xl items-start gap-x-16 gap-y-10 px-8 py-8 lg:grid-cols-2">
        <div className="flex flex-col gap-10">
          <Section title="Needs attention">
            {attention.length === 0 ? (
              <p className="flex items-center gap-2 py-3 text-sm text-ink-muted">
                <CircleCheck size={16} className="text-positive" />
                Nothing to do. Everything is categorized and covered.
              </p>
            ) : (
              <List>
                {attention.map((item) => (
                  <ListLink key={item.key} to={item.to}>
                    <CircleAlert size={16} className="shrink-0 text-issue" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-semibold">{item.title}</span>
                      <span className="truncate text-xs text-ink-muted">{item.detail}</span>
                    </span>
                    {item.amount !== undefined && (
                      <Currency className="text-sm text-negative-ink" amount={item.amount} />
                    )}
                  </ListLink>
                ))}
              </List>
            )}
          </Section>

          <Section title="Favorites">
            {ledger.favoritedBudgets.length === 0 ? (
              <p className="py-3 text-sm text-ink-muted">
                Star envelopes in the budget to see what they have left here.
              </p>
            ) : (
              <List>
                {ledger.favoritedBudgets.map((budget) => (
                  <ListLink key={budget.id} to="/budget">
                    <span className="min-w-0 flex-1 truncate text-sm">{budget.name}</span>
                    <AmountCell
                      amount={ledger.budgetAvailableForMonth(budget, month)}
                      highlightNegativeAmount
                      chip
                    />
                  </ListLink>
                ))}
              </List>
            )}
          </Section>
        </div>

        <div className="flex flex-col gap-10">
          {ledger.savingsGoals.length > 0 && (
            <Section title="Savings goals">
              <List>
                {ledger.savingsGoals.map((goal) => {
                  const percentage = Math.min(100, Math.round(goal.progress.percentage));
                  return (
                    <ListLink key={goal.id} to="/budget">
                      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="truncate text-sm font-semibold">
                            {goal.budget?.name || "Unknown"}
                          </span>
                          <span className="shrink-0 text-xs amount tabular-nums text-ink-muted">
                            {formatCurrency(goal.progress.current)} of{" "}
                            {formatCurrency(goal.targetAmount)}
                          </span>
                        </span>
                        <span className="h-1.5 overflow-hidden rounded-full bg-subtle">
                          <span
                            className="block h-full rounded-full bg-positive"
                            style={{ width: `${percentage}%` }}
                          />
                        </span>
                      </span>
                      <span className="w-10 shrink-0 text-right text-xs tabular-nums text-ink-muted">
                        {percentage}%
                      </span>
                    </ListLink>
                  );
                })}
              </List>
            </Section>
          )}

          <Section title="Accounts">
            <AccountList
              title="Budget"
              accounts={budgetAccounts}
              onAdd={() => setCreateAccountType("budget")}
            />
            {trackingAccounts.length > 0 && (
              <AccountList
                title="Tracking"
                accounts={trackingAccounts}
                onAdd={() => setCreateAccountType("tracking")}
              />
            )}
          </Section>
        </div>
      </div>

      <CreateAccountModal
        open={createAccountType !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setCreateAccountType(null);
        }}
        defaultType={createAccountType ?? "budget"}
      />
    </PageLayout>
  );
});

interface AttentionItem {
  key: string;
  to: string;
  title: string;
  detail: string;
  amount?: number;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</h2>
      {children}
    </section>
  );
}

function List({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-col divide-y divide-line", className)}>{children}</div>;
}

// The divider sits on the wrapper, so it stays straight under the rounded hover fill
function ListLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <div className="py-0.5">
      <Link
        to={to}
        className="group -mx-3 flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-subtle"
      >
        {children}
        <ChevronRight
          size={16}
          className="shrink-0 text-ink-faint transition-colors group-hover:text-ink-muted"
        />
      </Link>
    </div>
  );
}

const AccountList = observer(function AccountList({
  title,
  accounts,
  onAdd,
}: {
  title: string;
  accounts: Account[];
  onAdd: () => void;
}) {
  return (
    <div className="mb-4 flex flex-col">
      <div className="flex items-center justify-between border-b border-line py-2 text-sm">
        <span className="font-semibold">{title}</span>
        <Currency className="font-semibold" amount={sum(accounts)} />
      </div>
      <List>
        {accounts.map((account) => (
          <ListLink key={account.id} to={`/ledger/${account.name}`}>
            <span className="min-w-0 flex-1 truncate text-sm">{account.name}</span>
            <Currency
              className={cn("text-sm", account.currentBalance < 0 && "text-negative-ink")}
              amount={account.currentBalance}
            />
          </ListLink>
        ))}
      </List>
      <button
        type="button"
        onClick={onAdd}
        className="-mx-3 flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
      >
        <Plus size={14} />
        Add {title.toLowerCase()} account
      </button>
    </div>
  );
});
