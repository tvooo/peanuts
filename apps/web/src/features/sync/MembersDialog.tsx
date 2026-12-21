import { encodeKey, formatFingerprint } from "@peanuts/sync";
import { Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Device } from "@/app/device";
import { notify } from "@/app/toast";
import { Field } from "@/components/Field";
import { Badge } from "@/components/ui/badge";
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
import { approve, type Member, membersOf, removeMember } from "@/models/members";
import { useReplicaChanges } from "@/utils/useReplicaChanges";
import { VerifyDialog } from "./PeopleDialogs";
import { copy } from "./SyncDialogs";

export interface MembersOf {
  space: string;
  /** Undefined while the ledger waits for a key */
  name?: string;
}

/** By the user's name for them; undefined for members shown by fingerprint */
const nameFor = (m: Member) => (m.me ? "You" : m.name);

/**
 * A ledger's members and space ID: verifying members, giving them its key or accepting theirs,
 * and removing them (docs/sync.md §8.3, §8.4)
 */
export function MembersDialog({
  device,
  ledger,
  onClose,
}: {
  device: Device;
  /** The dialog is open while it's set */
  ledger: MembersOf | null;
  onClose: () => void;
}) {
  useReplicaChanges(device);
  const [verifying, setVerifying] = useState<string>();
  const [removing, setRemoving] = useState<Member>();
  const space = ledger?.space ?? "";
  const members = ledger ? membersOf(device, space) : [];
  const removed = members.some((m) => m.me && m.removed);
  const waiting = ledger !== null && ledger.name === undefined;

  /** What a member's row says, and what the user can do */
  const stateOf = (m: Member): { badge?: string; action?: ReactNode } => {
    if (m.me || m.removed) return {};
    const button = (label: string, onClick: () => void) => (
      <Button size="sm" onClick={onClick}>
        {label}
      </Button>
    );
    const verify = (label: string) => button(label, () => setVerifying(encodeKey(m.publicKey)));
    const approveThem = (label: string) =>
      button(label, () => void approve(device, space, m.fingerprint, Date.now()));
    if (!m.verified)
      return { badge: m.offers ? "Verify to read" : "Not verified", action: verify("Verify…") };
    if (waiting && m.offers)
      return { badge: "Shared a key with you", action: approveThem("Accept") };
    if (!waiting && !removed && !m.approved)
      return { badge: m.hasKey ? undefined : "Waiting for a key", action: approveThem("Give key") };
    return { action: verify("Rename…") };
  };

  return (
    <Dialog open={ledger !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {waiting ? "Shared ledger" : `Members of ${ledger?.name || "Untitled"}`}
          </DialogTitle>
          <DialogDescription>
            {waiting
              ? "It was shared with you. Accept it from a member you verified, if you expect them to share a ledger with you."
              : "Verify members, then give them the key. They get it when this device syncs."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {removed && (
            <p className="text-sm text-issue-ink">
              You were removed. You keep what you could read, but not what’s written from now on.
            </p>
          )}
          <ul className="-my-2 flex flex-col divide-y divide-line">
            {members
              .map((m) => ({ m, state: stateOf(m) }))
              .map(({ m, state }) => (
                <li key={m.fingerprint} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {nameFor(m) ?? (
                        <span className="font-mono">{formatFingerprint(m.fingerprint)}</span>
                      )}
                      {m.removed && <Badge>Removed</Badge>}
                      {state.badge && <Badge tone="issue">{state.badge}</Badge>}
                    </div>
                    {nameFor(m) && (
                      <div className="font-mono text-xs text-ink-muted">
                        {formatFingerprint(m.fingerprint)}
                      </div>
                    )}
                  </div>
                  {state.action}
                  {!m.me && !m.removed && !removed && !waiting && (
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>
                      Remove…
                    </Button>
                  )}
                </li>
              ))}
          </ul>
          <Field
            label="Space ID"
            hint={
              <>
                To share it, run <code>peanuts-server access {"<space ID> <person>"} write</code> on
                the server.
              </>
            }
          >
            <div className="flex items-center gap-2">
              <code className="grow truncate rounded-lg border border-line bg-ground px-3 py-2 font-mono text-sm">
                {space}
              </code>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Copy the space ID"
                title="Copy"
                onClick={() => void copy(space, "Space ID")}
              >
                <Copy />
              </Button>
            </div>
          </Field>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
        <VerifyDialog
          device={device}
          publicKey={verifying}
          onClose={() => setVerifying(undefined)}
        />
        <RemoveDialog
          device={device}
          space={space}
          member={removing}
          onClose={() => setRemoving(undefined)}
        />
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({
  device,
  space,
  member,
  onClose,
}: {
  device: Device;
  space: string;
  member: Member | undefined;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const command = `peanuts-server access ${space} <person> none`;
  const remove = async () => {
    if (!member) return;
    setBusy(true);
    try {
      await removeMember(device, space, member.fingerprint, Date.now());
      notify(`Removed. Ask the operator to set their access to none.`);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={member !== undefined} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {(member && nameFor(member)) ?? "this member"}?</DialogTitle>
          <DialogDescription>
            They keep what they could read. What’s written from now on uses a new key they don’t
            get.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm">
            They can still sync the ledger until the operator sets their access to none, on the
            server:
          </p>
          <div className="flex items-center gap-2">
            <code className="grow truncate rounded-lg border border-line bg-ground px-3 py-2 font-mono text-sm">
              {command}
            </code>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Copy the command"
              title="Copy"
              onClick={() => void copy(command, "Command")}
            >
              <Copy />
            </Button>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="destructive"
            className="mr-auto"
            disabled={busy}
            onClick={() => void remove()}
          >
            Remove member
          </Button>
          <DialogClose asChild>
            <Button>Cancel</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
