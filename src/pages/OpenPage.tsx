import { del, get, set } from "idb-keyval";
import { FileText, FolderOpen, PiggyBank, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { RecentFile } from "@/App";
import { Button } from "@/components/ui/button";
import { createEmptyLedgerJSON } from "@/data/emptyLedger";
import { useLedger } from "@/utils/useLedger";

export const OpenPage = () => {
  const { ledger, openLedger } = useLedger();
  const navigate = useNavigate();
  const [files, setFiles] = useState<RecentFile[]>([]);

  const removeFile = async (recentFileToRemove: RecentFile) => {
    const updated = files.filter((f) => f.fileHandle.name !== recentFileToRemove.fileHandle.name);
    setFiles(updated);
    if (updated.length > 0) {
      await set(`peanuts:recentFileHandles`, updated);
    } else {
      await del(`peanuts:recentFileHandles`);
    }
  };

  useEffect(() => {
    if (ledger) {
      navigate("/dashboard");
    }
  }, [navigate, ledger]);

  useEffect(() => {
    get(`peanuts:recentFileHandles`).then((recentFiles: RecentFile[] | undefined) => {
      if (recentFiles && recentFiles.length > 0) {
        setFiles(recentFiles);
      }
    });
  }, []);

  return (
    <main className="flex min-h-screen grow items-center justify-center bg-ground p-6">
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-float">
        <div className="flex items-center gap-3 px-6 pt-6 pb-5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-positive-soft text-positive-ink">
            <PiggyBank size={22} />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">Peanuts</h1>
            <p className="text-sm text-ink-muted">Envelope budgeting, in a file you own.</p>
          </div>
        </div>

        <div className="flex flex-col gap-2 px-6 pb-6">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Recently opened
          </h2>
          {files.length > 0 ? (
            <div className="-mx-3 flex flex-col">
              {files.map((recentFile) => (
                <div
                  key={recentFile.fileHandle.name}
                  className="group flex items-center rounded-lg transition-colors hover:bg-subtle"
                >
                  <button
                    type="button"
                    onClick={() => openLedger(recentFile.fileHandle)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5 text-left"
                  >
                    <FileText size={16} className="shrink-0 text-ink-muted" />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-sm font-semibold">
                        {recentFile.ledgerName || recentFile.fileHandle.name}
                      </span>
                      {recentFile.ledgerName && (
                        <span className="truncate text-xs text-ink-muted">
                          {recentFile.fileHandle.name}
                        </span>
                      )}
                    </span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="mr-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => removeFile(recentFile)}
                    aria-label={`Remove ${recentFile.fileHandle.name} from the list`}
                    title="Remove from the list"
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-2 text-sm text-ink-muted">
              No ledgers yet. Open one, or start a new one.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-line bg-ground/50 px-6 py-4">
          <Button onClick={() => createLedger(openLedger)}>
            <Plus />
            New ledger
          </Button>
          <Button variant="primary" className="ml-auto" onClick={() => openLedger()}>
            <FolderOpen />
            Open ledger…
          </Button>
        </div>
      </div>
    </main>
  );
};

async function createLedger(openLedger: (fh: FileSystemFileHandle) => Promise<void>) {
  try {
    const fileHandle = await (window as any).showSaveFilePicker({
      suggestedName: "budget.json",
      types: [
        {
          description: "Peanuts Budget File",
          accept: { "application/json": [".json"] },
        },
      ],
    });

    const emptyLedger = createEmptyLedgerJSON("My Budget");
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(emptyLedger, null, 2));
    await writable.close();

    await openLedger(fileHandle);
  } catch (error) {
    // User cancelled the save dialog
    if ((error as Error).name !== "AbortError") {
      console.error("Failed to create ledger:", error);
    }
  }
}
