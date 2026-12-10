import { MemoryStorage } from "@peanuts/sync";
import { get, set } from "idb-keyval";
import { reaction } from "mobx";
import { useCallback, useEffect, useRef, useState } from "react";
import { HashRouter, Route, Routes } from "react-router";
import { CommandHost } from "@/app/CommandHost";
import { CommandRegistry } from "@/app/commands";
import { ErrorBoundary } from "@/app/ErrorBoundary";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toPlainDate } from "@/models/fields";
import { Ledger } from "@/models/Ledger";
import { exportLedgerFile } from "@/models/ledgerFile";
import { importLedger, openSession } from "@/models/session";
import { LedgerContext } from "@/utils/useLedger";
import { AccountPage } from "./pages/AccountPage";
import BudgetPage from "./pages/BudgetPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LedgerPage } from "./pages/LedgerPage";
import { OpenPage } from "./pages/OpenPage";
import { PayeesPage } from "./pages/PayeesPage";
import { RecurringTransactionsPage } from "./pages/RecurringTransactionsPage";
import { ReportsPage } from "./pages/ReportsPage";

export interface RecentFile {
  fileHandle: FileSystemFileHandle;
  ledgerName: string;
}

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

export default function App() {
  const [fileHandle, setFileHandle] = useState<FileSystemFileHandle | null>(null);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const changeCountRef = useRef(0);

  // Saving stands in for a sync attempt: it generates what's due first (docs/sync.md §9.5)
  const saveLedger = useCallback(async () => {
    if (!ledger || !fileHandle) return;
    await ledger.generate();
    const writableStream = await fileHandle.createWritable();
    await writableStream.write(JSON.stringify(exportLedgerFile(ledger), null, 2));
    await writableStream.close();
    ledger.markClean();
    changeCountRef.current = 0;
  }, [ledger, fileHandle]);

  // Auto-save
  useEffect(() => {
    if (!ledger || !fileHandle) return;

    let debounceTimeout: number | null = null;
    const dispose = reaction(
      () => ledger._version,
      () => {
        if (debounceTimeout) clearTimeout(debounceTimeout);
        debounceTimeout = window.setTimeout(() => {
          debounceTimeout = null;
          changeCountRef.current++;

          // Auto-save after 5 changes
          if (changeCountRef.current >= 5) {
            saveLedger();
          }
        }, 500);
      }
    );

    // Warn before leaving with unsaved changes, including ones still being debounced
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (ledger.isDirty || debounceTimeout) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    // Every minute: a new day generates what became due, and changes get saved
    const interval = window.setInterval(() => {
      const today = toPlainDate(new Date());
      if (today !== ledger.today) {
        ledger.setToday(today);
        ledger.generate();
      }
      if (ledger.isDirty) saveLedger();
    }, 60000);

    return () => {
      dispose();
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (debounceTimeout) clearTimeout(debounceTimeout);
      clearInterval(interval);
    };
  }, [ledger, fileHandle, saveLedger]);

  // A file opens as a ledger kept in memory; saving exports it
  useEffect(() => {
    if (!fileHandle) return;
    let cancelled = false;
    let opened: Ledger | null = null;
    async function open(fileHandle: FileSystemFileHandle) {
      const file = await fileHandle.getFile();
      if (!file.name.endsWith("json") && !file.name.endsWith("pbj")) return;
      const session = await openSession(new MemoryStorage());
      const space = await importLedger(session, JSON.parse(await file.text()));
      const l = new Ledger(session.client, space, { me: session.me.fingerprint });
      await session.client.generate();
      if (cancelled) {
        l.dispose();
        return;
      }
      opened = l;
      setLedger(l);

      // Update recent files with ledger name
      const recentFiles: RecentFile[] = (await get(`peanuts:recentFileHandles`)) || [];
      const updated = recentFiles.map((rf) =>
        rf.fileHandle.name === fileHandle.name ? { ...rf, ledgerName: l.name } : rf
      );
      await set(`peanuts:recentFileHandles`, updated);
    }
    open(fileHandle);
    return () => {
      cancelled = true;
      opened?.dispose();
    };
  }, [fileHandle]);

  return (
    <LedgerContext.Provider
      value={{
        ledger,
        saveLedger,
        openLedger: async (fh?: FileSystemFileHandle) => {
          let fileHandleToOpen: FileSystemFileHandle;

          if (fh) {
            await verifyPermission(fh, true);
            fileHandleToOpen = fh;
          } else {
            const result = await (window as any).showOpenFilePicker();
            [fileHandleToOpen] = result;
          }

          // Update recent files list
          const recentFiles: RecentFile[] = (await get(`peanuts:recentFileHandles`)) || [];
          // Remove duplicate if exists (compare by name)
          const filtered = recentFiles.filter((f) => f.fileHandle.name !== fileHandleToOpen.name);
          // Add to front with placeholder name (will be updated after ledger loads)
          const updated = [{ fileHandle: fileHandleToOpen, ledgerName: "" }, ...filtered].slice(
            0,
            10
          );
          await set(`peanuts:recentFileHandles`, updated);

          setFileHandle(fileHandleToOpen);
        },
        fileHandle,
      }}
    >
      <AppContent />
    </LedgerContext.Provider>
  );
}

async function verifyPermission(fileHandle: FileSystemFileHandle, readWrite: boolean) {
  if (!fileHandle) {
    return false;
  }
  const options = { mode: "read" };
  if (readWrite) {
    options.mode = "readwrite";
  }
  // Check if permission was already granted. If so, return true.
  if ((await (fileHandle as any).queryPermission(options)) === "granted") {
    return true;
  }
  // Request permission. If the user grants permission, return true.
  if ((await (fileHandle as any).requestPermission(options)) === "granted") {
    return true;
  }
  // The user didn't grant permission, so return false.
  return false;
}
