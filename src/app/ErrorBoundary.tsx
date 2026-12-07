import { Component, type ReactNode } from "react";
import { useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { LedgerContext } from "@/utils/useLedger";

interface State {
  error: Error | null;
  saved: boolean;
}

class Boundary extends Component<{ children: ReactNode }, State> {
  static contextType = LedgerContext;
  declare context: React.ContextType<typeof LedgerContext>;
  state: State = { error: null, saved: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(error, info.componentStack);
  }

  save = async () => {
    await this.context.saveLedger();
    this.setState({ saved: true });
  };

  render() {
    const { error, saved } = this.state;
    if (!error) return this.props.children;
    const dirty = this.context.ledger?.isDirty && !saved;

    return (
      <div className="mx-auto flex max-w-lg flex-col gap-4 p-12">
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="text-sm text-ink-muted">
          {dirty
            ? "Your changes are still in memory. Save them before reloading."
            : "Your data is saved."}
        </p>
        <pre className="overflow-auto rounded-lg bg-subtle p-3 text-xs">{error.message}</pre>
        <div className="flex gap-2">
          {dirty && (
            <Button variant="primary" onClick={this.save}>
              Save changes
            </Button>
          )}
          <Button
            variant={dirty ? "secondary" : "primary"}
            onClick={() => window.location.reload()}
          >
            Reload
          </Button>
          <Button variant="ghost" asChild>
            <a href="#/dashboard">Go to dashboard</a>
          </Button>
        </div>
      </div>
    );
  }
}

/** Catches render errors in a page; navigating elsewhere tries again */
export function ErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary key={pathname}>{children}</Boundary>;
}
