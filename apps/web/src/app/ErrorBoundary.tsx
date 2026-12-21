import { Component, type ReactNode } from "react";
import { useLocation } from "react-router";
import { Button } from "@/components/ui/button";

interface State {
  error: Error | null;
}

class Boundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="mx-auto flex max-w-lg flex-col gap-4 p-12">
        <h1 className="text-xl font-semibold">Something went wrong</h1>
        <p className="text-sm text-ink-muted">Your data is saved on this device.</p>
        <pre className="overflow-auto rounded-lg bg-subtle p-3 text-xs">{error.message}</pre>
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => window.location.reload()}>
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
