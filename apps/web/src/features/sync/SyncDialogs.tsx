import { formatRecoveryCode } from "@peanuts/sync";
import { Copy } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import type { Device } from "@/app/device";
import { notify } from "@/app/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ledgersIn } from "@/models/session";
import { useLedger } from "@/utils/useLedger";
import { LinkedVerifyDialog } from "./PeopleDialogs";

/**
 * What syncing asks of the user wherever they are: storing the recovery key, lost access, and
 * verifying a person whose link the page opened
 */
export const SyncDialogs = observer(function SyncDialogs() {
  const { device } = useLedger();
  if (!device) return null;
  return (
    <>
      <RecoveryKeyDialog device={device} />
      <LostAccessDialog device={device} />
      <LinkedVerifyDialog device={device} />
    </>
  );
});

export const copy = async (text: string, what: string) => {
  await navigator.clipboard.writeText(text);
  notify(`${what} copied`);
};

/** Shows the recovery key until the user confirms they stored it (docs/sync.md §8.2) */
const RecoveryKeyDialog = observer(function RecoveryKeyDialog({ device }: { device: Device }) {
  const { sync } = device;
  const [stored, setStored] = useState(false);
  const [later, setLater] = useState(false);
  const code = sync.recovery;
  return (
    <Dialog open={code !== undefined && !later} onOpenChange={(open) => setLater(!open)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Store your recovery key</DialogTitle>
          <DialogDescription>
            It sets up another device, and reads your ledgers if you lose this one. Nobody else has
            it, not even the server. Keep it in your password manager.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex items-center gap-2 rounded-lg border border-line bg-ground px-4 py-3">
            <code className="grow font-mono text-[15px] font-semibold tracking-wide">
              {code && formatRecoveryCode(code)}
            </code>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Copy the recovery key"
              title="Copy"
              onClick={() => code && void copy(formatRecoveryCode(code), "Recovery key")}
            >
              <Copy />
            </Button>
          </div>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={stored} onCheckedChange={(v) => setStored(v === true)} />I stored my
            recovery key
          </label>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setLater(true)}>Later</Button>
          <Button variant="primary" disabled={!stored} onClick={() => void sync.confirmRecovery()}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});

/** After a restore, asks before deleting ledgers to which access was lost (docs/sync.md §5) */
const LostAccessDialog = observer(function LostAccessDialog({ device }: { device: Device }) {
  const { sync } = device;
  const names = new Map(ledgersIn(device.client.replica).map((l) => [l.space, l.name]));
  const lost = sync.lost ?? [];
  return (
    <Dialog open={sync.lost !== undefined} onOpenChange={(open) => !open && sync.answerLost(false)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Access to ledgers was removed</DialogTitle>
          <DialogDescription>
            The server was restored from a backup in which you can’t open these ledgers.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="list-disc pl-5 text-sm">
            {lost.map((s) => (
              <li key={s.id}>{names.get(s.id) || s.id}</li>
            ))}
          </ul>
          <p className="text-sm text-ink-muted">
            Kept ledgers stay on this device, and sync again once you have access.
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="destructive" className="mr-auto" onClick={() => sync.answerLost(true)}>
            Delete from this device
          </Button>
          <Button variant="primary" onClick={() => sync.answerLost(false)}>
            Keep
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});
