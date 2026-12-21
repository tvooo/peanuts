import { decodeKey, fingerprintOf, formatFingerprint, verifyLink } from "@peanuts/sync";
import { observer } from "mobx-react-lite";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Device } from "@/app/device";
import { pageAddress, verifyKeyOf } from "@/app/sync";
import { notify } from "@/app/toast";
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
import { nameOf, verifyPerson } from "@/models/members";
import { QrCode } from "./QrCode";

interface DialogProps {
  device: Device;
  open: boolean;
  onClose: () => void;
}

/** A fingerprint in 8 groups of 4 digits, for comparing (docs/sync.md §8.2) */
export function Fingerprint({ fingerprint }: { fingerprint: string }) {
  return (
    <div className="grid grid-cols-4 gap-x-4 gap-y-1 rounded-lg border border-line bg-ground px-4 py-3 font-mono text-[15px] font-semibold tracking-wide">
      {formatFingerprint(fingerprint)
        .split(" ")
        .map((group, i) => (
          <span key={`${i}${group}`}>{group}</span>
        ))}
    </div>
  );
}

/** This person's fingerprint, and a QR code that opens the verify link */
export function FingerprintDialog({ device, open, onClose }: DialogProps) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Your fingerprint</DialogTitle>
          <DialogDescription>
            Someone verifies you by comparing it with what their device shows, or by scanning the
            code.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Fingerprint fingerprint={device.me.fingerprint} />
          <QrCode
            text={verifyLink(pageAddress(), device.me.publicKey)}
            className="mx-auto size-56"
          />
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Verifying a person: their fingerprint to compare, and a name for them (docs/sync.md §8.4) */
export function VerifyDialog({
  device,
  publicKey,
  onClose,
}: {
  device: Device;
  /** Theirs, encoded; the dialog is open while it's set */
  publicKey: string | undefined;
  onClose: () => void;
}) {
  const key = decodeKey(publicKey);
  const fingerprint = key && fingerprintOf(key);
  const mine = fingerprint === device.me.fingerprint;
  const known = fingerprint ? nameOf(device, fingerprint) : undefined;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (fingerprint) setName(known ?? "");
  }, [fingerprint, known]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!key || mine || !name.trim()) return;
    setBusy(true);
    try {
      await verifyPerson(device, key, name.trim(), Date.now());
      notify(`${name.trim()} is verified`);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={fingerprint !== undefined} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <form className="contents" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{known ? `${known} is verified` : "Verify a person"}</DialogTitle>
            <DialogDescription>
              {mine
                ? "This is your own fingerprint."
                : "Compare it with the one their device shows under Your fingerprint, on the ledgers page. Verify only if every digit matches."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {fingerprint && <Fingerprint fingerprint={fingerprint} />}
            {!mine && (
              <Field label="Name" hint="Shown for them in the ledgers you share">
                <Input
                  autoFocus
                  maxLength={50}
                  placeholder="Ana"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
            )}
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            {!mine && (
              <Button variant="primary" type="submit" disabled={busy || !name.trim()}>
                {known ? "Save name" : "Verify"}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The person to verify from a verify link or a scan, once this device holds the identity */
export const LinkedVerifyDialog = observer(function LinkedVerifyDialog({
  device,
}: {
  device: Device;
}) {
  const { sync } = device;
  return (
    <VerifyDialog
      device={device}
      publicKey={sync.identity === "mine" ? sync.verifying : undefined}
      onClose={() => sync.offerVerify(undefined)}
    />
  );
});

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare const BarcodeDetector: { new (options: { formats: string[] }): Detector } | undefined;
const canScan = () =>
  typeof BarcodeDetector !== "undefined" && navigator.mediaDevices?.getUserMedia !== undefined;

/** Finds the person to verify: by scanning their QR code where the browser can, or their link */
export function FindPersonDialog({ device, open, onClose }: DialogProps) {
  const [link, setLink] = useState("");
  const [wrong, setWrong] = useState(false);
  useEffect(() => {
    if (open) {
      setLink("");
      setWrong(false);
    }
  }, [open]);
  const take = (text: string) => {
    const ok = device.sync.offerVerify(verifyKeyOf(text));
    if (ok) onClose();
    return ok;
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            setWrong(!take(link));
          }}
        >
          <DialogHeader>
            <DialogTitle>Verify a person</DialogTitle>
            <DialogDescription>
              Scan the code their device shows under Your fingerprint, on the ledgers page. A
              phone’s camera app opens it too.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {open && canScan() && <Scanner onCode={take} />}
            <Field label="Or paste their link">
              <Input
                autoComplete="off"
                spellCheck={false}
                placeholder={`${pageAddress()}#verify=…`}
                value={link}
                onChange={(e) => {
                  setLink(e.target.value);
                  setWrong(false);
                }}
              />
            </Field>
            {wrong && (
              <p className="text-sm text-issue-ink">That isn’t a link to verify someone.</p>
            )}
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            <Button variant="primary" type="submit" disabled={!link.trim()}>
              Continue
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The camera, until it sees a code `onCode` takes */
function Scanner({ onCode }: { onCode: (text: string) => boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const take = useRef(onCode);
  take.current = onCode;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const detector = BarcodeDetector && new BarcodeDetector({ formats: ["qr_code"] });
    const scan = async () => {
      const element = video.current;
      if (stopped || !element || !detector) return;
      const codes = await detector.detect(element).catch(() => []);
      if (stopped || codes.some((c) => take.current(c.rawValue))) return;
      timer = setTimeout(scan, 250);
    };
    (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        stream = media;
        if (stopped || !video.current) {
          for (const track of media.getTracks()) track.stop();
          return;
        }
        video.current.srcObject = media;
        await video.current.play();
        void scan();
      } catch {
        if (!stopped) setFailed(true);
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
  }, []);

  if (failed) return <p className="text-sm text-ink-muted">The camera isn’t available.</p>;
  return (
    <video
      ref={video}
      muted
      playsInline
      className="aspect-square w-full rounded-lg border border-line bg-ground object-cover"
    />
  );
}
