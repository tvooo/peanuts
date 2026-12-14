import { useCallback, useEffect, useRef, useState } from "react";
import { HashRouter, Route, Routes } from "react-router";
import { CommandHost } from "@/app/CommandHost";
import { CommandRegistry } from "@/app/commands";
import { type Device, lastLedger, openDevice, saveSnapshotWhenHidden } from "@/app/device";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import type { PageLinks } from "@/app/sync";
import { notify } from "@/app/toast";
import { Loading } from "@/components/Loading";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SyncDialogs } from "@/features/sync/SyncDialogs";
import { toPlainDate } from "@/models/fields";
import { Ledger } from "@/models/Ledger";
import { ledgersIn } from "@/models/session";
import { LedgerContext } from "@/utils/useLedger";
import { AccountPage } from "./pages/AccountPage";
import BudgetPage from "./pages/BudgetPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LedgerPage } from "./pages/LedgerPage";
import { OpenPage } from "./pages/OpenPage";
import { PayeesPage } from "./pages/PayeesPage";
import { RecurringTransactionsPage } from "./pages/RecurringTransactionsPage";
import { ReportsPage } from "./pages/ReportsPage";

// Component that uses the ledger context - must be inside the provider
function AppContent() {
  return (
    <TooltipProvider>
      <HashRouter>
        <CommandRegistry>
          <ErrorBoundary>
            <Routes>
              <Route path="/" element={<OpenPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/budget" element={<BudgetPage />} />
              <Route path="/recurring" element={<RecurringTransactionsPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/ledger" element={<LedgerPage />} />
              <Route path="/ledger/:accountName" element={<AccountPage />} />
              <Route path="/payees" element={<PayeesPage />} />
            </Routes>
          </ErrorBoundary>
          <CommandHost />
        </CommandRegistry>
      </HashRouter>
    </TooltipProvider>
  );
}

/** Resolves once the browser has painted, so that a loading indicator shows before work */
const painted = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

export default function App({ links }: { links: PageLinks }) {
  const [device, setDevice] = useState<Device | null>(null);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [loading, setLoading] = useState<string | null>("Loading…");
  const [problem, setProblem] = useState<string | null>(null);
  const ledgerRef = useRef<Ledger | null>(null);
  const tasks = useRef(0);

  const busy = useCallback(async <T,>(what: string, task: () => Promise<T>) => {
    tasks.current++;
    setLoading(what);
    await painted();
    try {
      return await task();
    } finally {
      if (--tasks.current === 0) setLoading(null);
    }
  }, []);

  const show = useCallback((device: Device, space: string) => {
    const shown = new Ledger(device.client, space, {
      me: device.me.fingerprint,
      onError: (error) => {
        console.error(error);
        notify("A change couldn't be saved");
      },
    });
    ledgerRef.current?.dispose();
    ledgerRef.current = shown;
    lastLedger.set(space);
    setLedger(shown);
  }, []);

  const openLedger = useCallback(
    (space: string) =>
      busy("Opening ledger…", async () => {
        if (device) show(device, space);
      }),
    [busy, device, show]
  );

  // Opens storage, and the ledger this tab showed last
  useEffect(() => {
    let cancelled = false;
    let opened: Device | null = null;
    (async () => {
      try {
        const device = await openDevice(
          () =>
            setProblem(
              "Another tab updated Peanuts, or the browser closed its storage. Reload to go on."
            ),
          links
        );
        if (cancelled) return device.close();
        opened = device;
        const last = lastLedger.get();
        if (last && ledgersIn(device.client.replica).some((l) => l.space === last)) {
          setLoading("Opening ledger…");
          await painted();
          if (cancelled) return;
          show(device, last);
        }
        setDevice(device);
        setLoading(null);
      } catch (error) {
        console.error(error);
        if (!cancelled) setProblem("Peanuts couldn't open its storage in this browser.");
      }
    })();
    return () => {
      cancelled = true;
      ledgerRef.current?.dispose();
      ledgerRef.current = null;
      opened?.close();
    };
  }, [show, links]);

  useEffect(() => {
    if (!device) return;
    void device.sync.start();
    // Access to the shown ledger was lost (docs/sync.md §5)
    const stopWatching = device.client.replica.subscribe((change) => {
      const shown = ledgerRef.current;
      if (!shown || !change.dropped.includes(shown.space)) return;
      shown.dispose();
      ledgerRef.current = null;
      setLedger(null);
      window.location.hash = "#/";
    });
    const stopSaving = saveSnapshotWhenHidden(device.client);
    // A new day generates what became due (docs/sync.md §9.5)
    let today = toPlainDate(new Date());
    const interval = window.setInterval(() => {
      const now = toPlainDate(new Date());
      if (now === today) return;
      today = now;
      ledgerRef.current?.setToday(now);
      void device.client.generate();
    }, 60_000);
    return () => {
      device.sync.stop();
      stopWatching();
      stopSaving();
      clearInterval(interval);
    };
  }, [device]);

  if (problem)
    return (
      <div className="mx-auto flex max-w-lg flex-col items-start gap-4 p-12">
        <p className="text-sm">{problem}</p>
        <Button variant="primary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    );
  if (!device) return <Loading text={loading ?? "Loading…"} />;

  return (
    <LedgerContext.Provider value={{ ledger, device, openLedger, busy }}>
      <AppContent />
      <SyncDialogs />
      {loading && <Loading text={loading} overlay />}
    </LedgerContext.Provider>
  );
}
