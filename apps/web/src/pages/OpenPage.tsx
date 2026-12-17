import { formatFingerprint } from "@peanuts/sync";
import { Download, FileText, Hourglass, Plus, Upload, Users } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { type Device, download, saveSnapshotIfMany } from "@/app/device";
import { notify } from "@/app/toast";
import { Field } from "@/components/Field";
import { PeanutMark } from "@/components/PeanutMark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MembersDialog } from "@/features/sync/MembersDialog";
import { SyncPanel } from "@/features/sync/SyncPanel";
import { Ledger } from "@/models/Ledger";
import { exportLedgerFile } from "@/models/ledgerFile";
import { approve, nameOf, waitingLedgers } from "@/models/members";
import { createLedger, importLedger, ledgersIn } from "@/models/session";
import { useLedger } from "@/utils/useLedger";
import { useReplicaChanges } from "@/utils/useReplicaChanges";

const ledgersOn = (device: Device | null) =>
  device
    ? ledgersIn(device.client.replica).sort(
        (a, b) => a.name.localeCompare(b.name) || a.space.localeCompare(b.space)
      )
    : [];

/** The ledgers on this device, by name; follows changes from other tabs */
function useLedgerList(device: Device | null) {
  const [ledgers, setLedgers] = useState(() => ledgersOn(device));
  useEffect(() => {
    if (!device) return;
    setLedgers(ledgersOn(device));
    return device.client.replica.subscribe((change) => {
      if (change.dropped.length || change.cells.some((c) => c.record === "ledger"))
        setLedgers(ledgersOn(device));
    });
  }, [device]);
  return ledgers;
}

export const OpenPage = observer(function OpenPage() {
  const { ledger, device, openLedger, busy } = useLedger();
  const navigate = useNavigate();
  const ledgers = useLedgerList(device);
  const [creating, setCreating] = useState(false);
  // The space whose members are shown
  const [members, setMembers] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Spaces the server syncs, once this device paired and synced
  const writable = device?.sync.phase === "local" ? undefined : device?.sync.writable;
  useReplicaChanges(device);
  const waiting =
    device && writable && device.sync.identity === "mine" ? waitingLedgers(device, writable) : [];
  const shown = members
    ? { space: members, name: ledgers.find((l) => l.space === members)?.name }
    : null;
  const nameFor = (fingerprint: string) =>
    (device && nameOf(device, fingerprint)) ?? formatFingerprint(fingerprint).slice(0, 9);
  /** Joins a ledger shared by verified members: never on its own (docs/sync.md §8.4) */
  const accept = (space: string, from: string[]) => {
    if (device) for (const f of from) void approve(device, space, f, Date.now());
  };

  const open = async (space: string) => {
    if (ledger?.space !== space) await openLedger(space);
    navigate("/dashboard");
  };

  const create = (name: string) => {
    setCreating(false);
    return busy("Creating ledger…", async () => {
      if (device) await open(await createLedger(device, name));
    });
  };

  const importFile = (file: File) =>
    busy("Importing…", async () => {
      if (!device) return;
      let space: string;
      try {
        const data = JSON.parse(await file.text());
        if (!data.name) data.name = file.name.replace(/\.[^.]*$/, "");
        space = await importLedger(device, data);
      } catch (error) {
        console.error(error);
        notify(`${file.name} isn't a ledger file Peanuts can read`);
        return;
      }
      await saveSnapshotIfMany(device.client);
      await open(space);
    });

  const exportFile = (space: string, name: string) =>
    busy("Exporting…", async () => {
      if (!device) return;
      const shown = ledger?.space === space ? ledger : new Ledger(device.client, space);
      const data = exportLedgerFile(shown);
      if (shown !== ledger) shown.dispose();
      download(`${name || "Ledger"}.json`, JSON.stringify(data, null, 2));
    });

  return (
    <main className="flex min-h-screen grow items-center justify-center bg-ground p-6">
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-float">
        <div className="flex items-center gap-3 px-6 pt-6 pb-5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-positive-soft text-positive-ink">
            <PeanutMark size={26} />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">Peanuts</h1>
            <p className="text-sm text-ink-muted">Envelope budgeting, encrypted on your devices.</p>
          </div>
        </div>

        <div className="flex flex-col gap-2 px-6 pb-6">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Ledgers</h2>
          {ledgers.length + waiting.length > 0 ? (
            <div className="-mx-3 flex flex-col">
              {ledgers.map(({ space, name }) => (
                <div
                  key={space}
                  className="group flex items-center rounded-lg transition-colors hover:bg-subtle"
                >
                  <button
                    type="button"
                    onClick={() => open(space)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5 text-left"
                  >
                    <FileText size={16} className="shrink-0 text-ink-muted" />
                    <span className="truncate text-sm font-semibold">{name || "Untitled"}</span>
                    {writable && !writable.includes(space) && (
                      <Badge title="The server doesn’t sync it to your other devices">
                        Only on this device
                      </Badge>
                    )}
                  </button>
                  {writable?.includes(space) && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={() => setMembers(space)}
                      aria-label={`Members of ${name || "Untitled"}`}
                      title="Members"
                    >
                      <Users />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="mr-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => exportFile(space, name)}
                    aria-label={`Export ${name || "Untitled"} as a file`}
                    title="Export as a file"
                  >
                    <Download />
                  </Button>
                </div>
              ))}
              {waiting.map(({ space, offers, unverified }) => (
                <div
                  key={space}
                  className="flex items-center rounded-lg transition-colors hover:bg-subtle"
                >
                  <button
                    type="button"
                    onClick={() => setMembers(space)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5 text-left"
                  >
                    <Hourglass size={16} className="shrink-0 text-ink-muted" />
                    <span className="truncate text-sm font-semibold text-ink-muted">
                      {offers.length
                        ? `${offers.map(nameFor).join(", ")} shared this ledger`
                        : "Shared ledger"}
                    </span>
                    {!offers.length && (
                      <Badge tone={unverified.length ? "issue" : "neutral"}>
                        {unverified.length ? "Verify to read" : "Waiting for a key"}
                      </Badge>
                    )}
                  </button>
                  {offers.length > 0 && (
                    <Button size="sm" className="mr-2" onClick={() => accept(space, offers)}>
                      Accept
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="py-2 text-sm text-ink-muted">
              No ledgers yet. Start a new one, or import a ledger file.
            </p>
          )}
        </div>

        <SyncPanel />

        <div className="flex items-center gap-2 border-t border-line bg-ground/50 px-6 py-4">
          <Button onClick={() => setCreating(true)}>
            <Plus />
            New ledger
          </Button>
          <Button className="ml-auto" onClick={() => fileInput.current?.click()}>
            <Upload />
            Import file…
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,.pbj,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importFile(file);
            }}
          />
        </div>
      </div>
      <CreateLedgerDialog open={creating} onOpenChange={setCreating} onCreate={create} />
      {device && <MembersDialog device={device} ledger={shown} onClose={() => setMembers(null)} />}
    </main>
  );
});

function CreateLedgerDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");
  useEffect(() => {
    if (open) setName("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onCreate(name.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>New ledger</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Field label="Name">
              <Input
                autoFocus
                placeholder="Household"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            <Button variant="primary" type="submit" disabled={!name.trim()}>
              Create ledger
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
