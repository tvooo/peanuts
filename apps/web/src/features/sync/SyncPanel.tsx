import { Copy } from "lucide-react";
import { observer } from "mobx-react-lite";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { type DeviceSync, deviceName } from "@/app/sync";
import { Field } from "@/components/Field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLedger } from "@/utils/useLedger";
import { FindPersonDialog, FingerprintDialog } from "./PeopleDialogs";
import { QrCode } from "./QrCode";
import { copy } from "./SyncDialogs";
import { errorText, statusText } from "./status";

type Open = "pair" | "enroll" | "add" | "fingerprint" | "verify" | null;
type Added = { link: string } | { error: string } | null;

/** Syncing on the ledgers page: its state, pairing, enrolling and adding devices, and verifying */
export const SyncPanel = observer(function SyncPanel() {
  const { device } = useLedger();
  const [open, setOpen] = useState<Open>(null);
  const [added, setAdded] = useState<Added>(null);
  if (!device) return null;
  const { sync } = device;
  const close = () => setOpen(null);
  const add = () => {
    setAdded(null);
    setOpen("add");
    void sync.addDevice().then(setAdded);
  };

  let text: string;
  let actions: ReactNode = null;
  if (sync.phase === "local") {
    text = "Pair this device with your server to sync your ledgers between devices.";
    actions = <Button onClick={() => setOpen("pair")}>Pair this device…</Button>;
  } else if (sync.phase === "wrong-person") {
    text = `This browser holds ${sync.owner?.name}’s ledgers, but is paired as ${sync.paired?.name}.`;
    actions = (
      <>
        <Button variant="destructive" onClick={() => void sync.discard()}>
          Discard {sync.owner?.name}’s data
        </Button>
        <Button onClick={() => setOpen("pair")}>Pair again…</Button>
      </>
    );
  } else if (sync.phase === "unpaired") {
    text = "This device isn’t paired anymore. Its ledgers are kept.";
    actions = <Button onClick={() => setOpen("pair")}>Pair again…</Button>;
  } else if (sync.identity === "other") {
    text = sync.linkFailed
      ? "The link didn’t set up this device. Enter your recovery key instead."
      : `Set up this device for ${sync.paired?.name} with your recovery key, or with a link from a device that is.`;
    actions = <Button onClick={() => setOpen("enroll")}>Enter recovery key…</Button>;
  } else {
    const error = sync.phase === "stopped" || sync.phase === "offline" ? errorText(sync.error) : "";
    text = [`${statusText(sync)} as ${sync.paired?.name}.`, error].filter(Boolean).join(" ");
    if (sync.identity === "mine")
      actions = (
        <>
          <Button onClick={add}>Add a device…</Button>
          <Button onClick={() => setOpen("fingerprint")}>Your fingerprint…</Button>
          <Button onClick={() => setOpen("verify")}>Verify a person…</Button>
        </>
      );
  }

  return (
    <div className="flex flex-col gap-3 border-t border-line px-6 py-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Sync</h2>
      <p className="text-sm">{text}</p>
      {sync.linkFailed && sync.error && (
        <p className="text-sm text-issue-ink">{errorText(sync.error)}</p>
      )}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      <PairDialog sync={sync} open={open === "pair"} onClose={close} />
      <EnrollDialog sync={sync} open={open === "enroll"} onClose={close} />
      <AddDeviceDialog result={added} open={open === "add"} onClose={close} />
      <FingerprintDialog device={device} open={open === "fingerprint"} onClose={close} />
      <FindPersonDialog device={device} open={open === "verify"} onClose={close} />
    </div>
  );
});

interface DialogProps {
  sync: DeviceSync;
  open: boolean;
  onClose: () => void;
}

function PairDialog({ sync, open, onClose }: DialogProps) {
  const [code, setCode] = useState("");
  const [name, setName] = useState(deviceName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const failed = await sync.pair(code, name.trim() || deviceName());
    setBusy(false);
    setError(failed);
    if (!failed) {
      setCode("");
      onClose();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <form className="contents" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Pair this device</DialogTitle>
            <DialogDescription>
              Run <code>peanuts-server codes &lt;name&gt;</code> on the server, and enter the code
              it prints.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Code">
              <Input
                autoFocus
                autoComplete="off"
                className="uppercase"
                placeholder="ABCD-EFGH"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <Field label="Name of this device" hint="Shown in the server’s list of devices">
              <Input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} />
            </Field>
            {error && <p className="text-sm text-issue-ink">{errorText(error)}</p>}
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            <Button variant="primary" type="submit" disabled={busy || !code.trim()}>
              Pair
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EnrollDialog({ sync, open, onClose }: DialogProps) {
  const [key, setKey] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    // Reloads the page if it works
    const ok = await sync.enrollWithRecovery(key);
    setBusy(false);
    setWrong(!ok);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <form className="contents" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Set up this device</DialogTitle>
            <DialogDescription>
              Enter the recovery key you stored when you set up your first device.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Recovery key">
              <Input
                autoFocus
                autoComplete="off"
                spellCheck={false}
                className="font-mono uppercase"
                placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setWrong(false);
                }}
              />
            </Field>
            {wrong && (
              <p className="text-sm text-issue-ink">That isn’t the recovery key of this person.</p>
            )}
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            <Button variant="primary" type="submit" disabled={busy || !key.trim()}>
              Set up device
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddDeviceDialog({ result, open, onClose }: Omit<DialogProps, "sync"> & { result: Added }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add a device</DialogTitle>
          <DialogDescription>
            Open this link on the new device within 10 minutes, or scan the code with its camera. It
            pairs the device and sets it up. Anyone with the link can, so send it only to yourself.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!result && <p className="text-sm text-ink-muted">Making a link…</p>}
          {result && "error" in result && (
            <p className="text-sm text-issue-ink">{errorText(result.error)}</p>
          )}
          {result && "link" in result && <QrCode text={result.link} className="mx-auto size-56" />}
          {result && "link" in result && (
            <div className="flex items-center gap-2">
              <Input readOnly value={result.link} onFocus={(e) => e.target.select()} />
              <Button
                variant="ghost"
                size="icon"
                aria-label="Copy the link"
                title="Copy"
                onClick={() => void copy(result.link, "Link")}
              >
                <Copy />
              </Button>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button">Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
