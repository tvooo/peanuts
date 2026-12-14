import { Cloud, CloudAlert, CloudOff, HardDrive, RefreshCw } from "lucide-react";
import { observer } from "mobx-react-lite";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { useLedger } from "@/utils/useLedger";
import { errorText, statusText } from "./status";

/** A small sync status: syncs on click, or leads to the ledgers page when setup is needed */
export const SyncStatus = observer(function SyncStatus() {
  const { device } = useLedger();
  if (!device) return null;
  const { sync } = device;
  const setup =
    sync.phase === "local" ||
    sync.phase === "unpaired" ||
    sync.phase === "wrong-person" ||
    sync.identity === "other";
  const Icon = setup
    ? sync.phase === "local"
      ? HardDrive
      : CloudAlert
    : sync.phase === "syncing"
      ? RefreshCw
      : sync.phase === "offline"
        ? CloudOff
        : sync.phase === "stopped"
          ? CloudAlert
          : Cloud;
  const label = (
    <>
      <Icon className={sync.phase === "syncing" ? "animate-spin" : undefined} />
      {statusText(sync)}
    </>
  );
  const title = errorText(sync.error) || undefined;
  return setup ? (
    <Button asChild variant="ghost" size="sm" className="justify-start" title={title}>
      <Link to="/">{label}</Link>
    </Button>
  ) : (
    <Button
      variant="ghost"
      size="sm"
      className="justify-start"
      title={title ?? "Sync now"}
      onClick={() => void sync.syncNow()}
    >
      {label}
    </Button>
  );
});
